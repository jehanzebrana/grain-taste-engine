"""Amazon Berkeley Objects (CC BY 4.0) -> data/raw/abo.jsonl

Stage 1 (once): stream abo-listings.tar, keep furniture/lighting listings as
                data/raw/abo/candidates.jsonl, then delete the tar.
Stage 2: de-duplicate colour/size variants, balance categories x brands, download the
         main image from the bucket's individual `images/original/<path>` keys.

Run:  python pipeline/ingest/abo.py [--target 1750]
"""
from __future__ import annotations

import argparse
import csv
import gzip
import json
import re
import tarfile
from collections import Counter, defaultdict

from common import RAW, balanced_order, clean, download_until, get, write_jsonl

BUCKET = "https://amazon-berkeley-objects.s3.amazonaws.com"
ABO = RAW / "abo"
ABO.mkdir(parents=True, exist_ok=True)
TAR = ABO / "abo-listings.tar"
IMAGES_CSV = ABO / "images.csv.gz"
CANDS = ABO / "candidates.jsonl"
CREDIT = "Amazon Berkeley Objects · CC BY 4.0"

TYPE_CAT = {
    "CHAIR": "chair", "BEAN_BAG_CHAIR": "chair", "SOFA": "sofa", "TABLE": "table",
    "DESK": "desk", "BED": "bed", "BED_FRAME": "bed", "HEADBOARD": "bed",
    "DRESSER": "storage", "CABINET": "storage", "SHELF": "storage", "BOOKCASE": "storage",
    "STOOL_SEATING": "stool", "OTTOMAN": "stool", "BENCH": "bench",
    "LAMP": "lighting", "LIGHT_FIXTURE": "lighting", "HOME_LIGHTING_AND_LAMPS": "lighting",
    "HOME_MIRROR": "mirror", "RUG": "rug",
}
GENERIC = {"FURNITURE", "HOME_FURNITURE_AND_DECOR", "OUTDOOR_LIVING", "HOME"}

NAME_RULES = [(c, re.compile(p, re.I)) for c, p in [
    ("lighting", r"\b(lamps?|pendants?|chandeliers?|sconces?|light fixtures?|flush[- ]mount|"
                 r"ceiling lights?|floor lights?|lanterns?|vanity lights?|wall lights?|"
                 r"track light(?:ing)?|torchiere)\b"),
    ("mirror", r"\bmirrors?\b"),
    ("rug", r"\b(rugs?)\b"),
    ("desk", r"\b(desks?|workstation)\b"),
    ("table", r"\b(tables?|nightstands?|night stands?|consoles?)\b"),
    ("storage", r"\b(bookcases?|bookshel(?:f|ves)|shel(?:f|ves)|shelving|cabinets?|dressers?|"
                r"chests?|sideboards?|buffets?|credenzas?|wardrobes?|armoires?|tv stands?|"
                r"media (?:console|stand|center)|entertainment center|hutch|etagere|"
                r"storage (?:unit|tower|cube))\b"),
    ("sofa", r"\b(sofas?|couch(?:es)?|loveseats?|love seats?|sectionals?|futons?|settees?|"
             r"daybeds?|chaise(?: lounge)?s?)\b"),
    ("bench", r"\bbench(?:es)?\b"),
    ("stool", r"\b(stools?|barstools?|ottomans?|poufs?|footstools?|footrests?)\b"),
    ("chair", r"\b(chairs?|recliners?|armchairs?|rockers?|gliders?)\b"),
    ("bed", r"\b(beds?|headboards?|bed frames?|bunk beds?)\b"),
]]
EXCLUDE = re.compile(
    r"\b(covers?|slipcovers?|cushions?|pillows?|pads?|replacement|bulbs?|hardware|legs?|casters?|"
    r"wheels?|protectors?|sheets?|duvets?|comforters?|quilts?|blankets?|throws?|curtains?|"
    r"towels?|tablecloths?|placemats?|table runners?|cords?|hooks?|knobs?|pulls?|handles?|"
    r"picture frames?|photo frames?|hangers?|candles?|mattress(?:es)?|toppers?|skirts?|"
    r"risers?|umbrellas?|tents?|hammocks?|grills?|toys?|pet|dog|cat|kit|parts?|mats?|"
    r"organi[sz]ers?|trays?|baskets?|bins?|box(?:es)?|lamp ?shades?|shade only|harps?|"
    r"string lights?|night ?lights?|flashlights?|light strips?|led strips?|christmas|"
    r"book ?ends?|coasters?|wall art|decals?|stickers?|swatch(?:es)?|sample|"
    r"bed in a bag|bedding|bed set|sheet set|tool|adapter|extension)\b", re.I)
# utilitarian lighting (bare bulbs, shop/security/solar lights ...) is not "design lighting"
LIGHT_EXCLUDE = re.compile(
    r"\b(equivalent|gu10|br\d\d|par\d\d|a19|a21|b11|e2[67]|high ?bay|shop light|work light|"
    r"string lights?|strip lights?|solar|security|motion|wall pack|downlights?|recessed|holiday|"
    r"christmas|salt lamp|energy saving|flood ?lights?|utility|lumens?|\d+ ?lm|\d{4} ?k|watts?|"
    r"\d+(\.\d+)? ?w|moon lamp|office light|mirror)\b", re.I)
COLOURS = re.compile(
    r"\b(black|white|grey|gray|blue|navy|red|green|brown|beige|ivory|cream|tan|taupe|"
    r"charcoal|silver|gold|brass|bronze|nickel|chrome|pink|purple|yellow|orange|teal|"
    r"walnut|oak|espresso|natural|cognac|saddle|slate|light|dark|linen|denim|pewter|"
    r"indigo|sage|olive|mustard|rust|blush|aqua|turquoise|copper|antique|matte|brushed|"
    r"finish|colou?r|fabric|leather|velvet|left|right|facing|king|queen|twin|full|"
    r"small|medium|large|set of \d+|pack of \d+|\d+[- ]?(pack|piece|pc|inch|in|cm|w|h|d|l|ft|feet|seater)?)\b|"
    r"[\d.]+\s*[\"”']|\([^)]*\)", re.I)


def pick(vals, key="value"):
    """Prefer an English value from ABO's [{language_tag, value}] lists."""
    if not vals:
        return None
    for v in vals:
        if str(v.get("language_tag", "")).lower().startswith("en"):
            return clean(v.get(key))
    return None


def classify(ptype: str, name: str):
    head = re.split(r",| - | – | with | for ", name, maxsplit=1)[0]
    if EXCLUDE.search(head):
        return None
    best = None
    for i, (cat, rx) in enumerate(NAME_RULES):
        for m in rx.finditer(head):
            k = (m.end(), -i)
            if best is None or k > best[0]:
                best = (k, cat)
    by_name = best[1] if best else None
    by_type = TYPE_CAT.get(ptype)
    if by_type is None:                       # generic product type: need a clear name match
        return by_name
    if by_name is None:
        return by_type
    # specific type: let the name refine closely related classes only
    allowed = {"chair": {"stool", "bench", "sofa"}, "table": {"desk", "storage"},
               "stool": {"bench", "chair", "table"}, "sofa": {"chair", "bench", "stool", "bed"},
               "storage": {"table", "desk", "bench"}, "bed": {"sofa", "bench"},
               "bench": {"storage", "stool"}, "desk": {"table", "chair"}}
    return by_name if by_name in allowed.get(by_type, ()) else by_type


def in_to_cm(d, k):
    try:
        v = d[k]["normalized_value"]
        return round(float(v["value"]) * 2.54, 1) if v["unit"] == "inches" else None
    except (KeyError, TypeError, ValueError):
        return None


def extract():
    if not TAR.exists():
        print("downloading abo-listings.tar ...")
        r = get(f"{BUCKET}/archives/abo-listings.tar", timeout=600)
        TAR.write_bytes(r.content)
    n = kept = 0
    with tarfile.open(TAR) as tf, CANDS.open("w", encoding="utf-8", newline="\n") as out:
        for m in tf:
            if not m.name.endswith(".json.gz"):
                continue
            with gzip.open(tf.extractfile(m), "rt", encoding="utf-8") as f:
                for line in f:
                    n += 1
                    d = json.loads(line)
                    ptype = (d.get("product_type") or [{}])[0].get("value", "")
                    if ptype not in TYPE_CAT and ptype not in GENERIC:
                        continue
                    name = pick(d.get("item_name"))
                    if not name or not d.get("main_image_id"):
                        continue
                    cat = classify(ptype, name)
                    if not cat:
                        continue
                    dim = d.get("item_dimensions") or {}
                    out.write(json.dumps({
                        "item_id": d["item_id"], "domain": d.get("domain_name"),
                        "ptype": ptype, "category": cat, "name": name,
                        "brand": pick(d.get("brand")), "image_id": d["main_image_id"],
                        "material": "; ".join(dict.fromkeys(
                            clean(x.get("value")) for x in d.get("material") or []
                            if str(x.get("language_tag", "")).lower().startswith("en") and x.get("value"))) or None,
                        "country": d.get("country"),
                        "h": in_to_cm(dim, "height"), "l": in_to_cm(dim, "length"),
                        "w": in_to_cm(dim, "width"),
                    }, ensure_ascii=False) + "\n")
                    kept += 1
    print(f"listings scanned: {n}, furniture/lighting candidates: {kept}")
    TAR.unlink()
    print("deleted", TAR.name)


def load_image_meta():
    if not IMAGES_CSV.exists():
        IMAGES_CSV.write_bytes(get(f"{BUCKET}/images/metadata/images.csv.gz", timeout=300).content)
    with gzip.open(IMAGES_CSV, "rt", encoding="utf-8") as f:
        return {r["image_id"]: (int(r["height"]), int(r["width"]), r["path"]) for r in csv.DictReader(f)}


def brand_name(b):
    b = re.sub(r"^amazon brand\s*[-–—]\s*", "", b or "", flags=re.I).strip()
    b = re.sub(r"\s+by amazon(\.com)?$", "", b, flags=re.I).strip()
    b = {"amazon basics": "AmazonBasics", "amazon commercial": "AmazonCommercial",
         "umi.": "Umi", "umi": "Umi"}.get(b.lower(), b)
    return b or None


def title_of(name):
    t = re.sub(r"^amazon brand\s*[-–—]\s*", "", name, flags=re.I).strip()
    return t if len(t) <= 140 else t[:137].rsplit(" ", 1)[0] + "…"


def stem_of(c):
    t = title_of(c["name"]).lower()
    t = re.split(r",| - | – ", t, maxsplit=1)[0]
    t = COLOURS.sub(" ", t)
    t = re.sub(r"[^a-z& ]+", " ", t)
    b = (brand_name(c["brand"]) or "").lower()
    words = [w for w in t.split() if w not in b.split() and w not in ("by", "amazon")]
    if len(words) < 3:          # stem too generic to identify a product: keep the whole title
        words = re.sub(r"[^a-z0-9 ]+", " ", title_of(c["name"]).lower()).split()
    return b + "|" + " ".join(words)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=1750)
    args = ap.parse_args()
    if not CANDS.exists():
        extract()
    meta = load_image_meta()
    cands = [json.loads(l) for l in CANDS.open(encoding="utf-8")]
    cands = [c for c in cands if not (c["category"] == "lighting" and LIGHT_EXCLUDE.search(c["name"]))]

    # one listing per item_id (prefer amazon.com), with a usable >=500px original
    dom_rank = {"amazon.com": 0, "amazon.co.uk": 1, "amazon.ca": 2, "amazon.com.au": 3, "amazon.in": 4}
    by_item = {}
    for c in cands:
        im = meta.get(c["image_id"])
        if not im:
            continue
        ih, iw, path = im
        if max(ih, iw) < 500 or max(ih, iw) / max(1, min(ih, iw)) > 2.6:
            continue
        c["img_path"], c["img_long"] = path, max(ih, iw)
        r = dom_rank.get(c["domain"], 9)
        if c["item_id"] not in by_item or r < by_item[c["item_id"]][0]:
            by_item[c["item_id"]] = (r, c)
    items = [c for _, c in by_item.values()]

    # collapse colour / size variants: same brand + name stem, and same main image
    by_stem, seen_img = {}, set()
    for c in sorted(items, key=lambda c: (dom_rank.get(c["domain"], 9), -c["img_long"], c["item_id"])):
        if c["image_id"] in seen_img:
            continue
        k = stem_of(c)
        if k in by_stem:
            continue
        by_stem[k] = c
        seen_img.add(c["image_id"])
    uniq = list(by_stem.values())
    avail = Counter(c["category"] for c in uniq)
    print(f"candidates {len(cands)} -> unique items {len(items)} -> unique products {len(uniq)}")
    print("available:", dict(avail))

    want = {"chair": 380, "sofa": 300, "table": 280, "lighting": 260, "storage": 150,
            "stool": 130, "bed": 110, "desk": 50, "bench": 40, "mirror": 40, "rug": 40}
    scale = args.target / sum(want.values())
    quota = {k: min(avail[k], round(v * scale)) for k, v in want.items()}
    # hand unused quota to categories that still have supply (rug / mirror stay small)
    for _ in range(20):
        short = args.target - sum(quota.values())
        room = [k for k in quota if k not in ("rug", "mirror") and avail[k] > quota[k]]
        if short <= 0 or not room:
            break
        for k in room:
            quota[k] = min(avail[k], quota[k] + max(1, short // len(room)))
    print("quota:", quota)

    records = []
    for cat, q in quota.items():
        pool = [c for c in uniq if c["category"] == cat]
        for c in pool:
            c["id"] = f"abo-{c['item_id']}"
        ordered = list(balanced_order(pool, bucket_key=lambda c: brand_name(c["brand"]) or "?"))
        got = download_until(ordered, q, lambda c: f"{BUCKET}/images/original/{c['img_path']}",
                             workers=8, label=f"abo {cat}")
        for c in got:
            dims = sorted([x for x in (c["l"], c["w"]) if x], reverse=True)
            wcm = dims[0] if dims else None
            dcm = dims[1] if len(dims) > 1 else None
            parts = [f"W {wcm:g}" if wcm else None, f"D {dcm:g}" if dcm else None,
                     f"H {c['h']:g}" if c["h"] else None]
            parts = [p for p in parts if p]
            records.append({
                "id": c["id"], "source": "abo", "title": title_of(c["name"]),
                "maker": brand_name(c["brand"]), "date": None, "year": None,
                "category": cat, "category_raw": c["ptype"], "materials": c["material"],
                "origin": None, "dims": (" × ".join(parts) + " cm") if parts else None,
                "width_cm": wcm, "height_cm": c["h"], "depth_cm": dcm, "credit": CREDIT,
                "url": f"https://www.{c['domain'] if str(c['domain']).startswith('amazon.') else 'amazon.com'}/dp/{c['item_id']}",
                "w": c["px"][0], "h": c["px"][1],
            })
        print(cat, len(got))
    write_jsonl(RAW / "abo.jsonl", records)
    print("wrote", len(records), "records; brands:",
          Counter(r["maker"] for r in records).most_common(12))


if __name__ == "__main__":
    main()
