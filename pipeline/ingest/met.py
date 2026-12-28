"""The Metropolitan Museum of Art (CC0) -> data/raw/met.jsonl

Run:  python pipeline/ingest/met.py [--target 1130]
Search results and object records are cached under data/raw/cache/met (resumable).
"""
from __future__ import annotations

import argparse
import re
from concurrent.futures import ThreadPoolExecutor

from tqdm import tqdm

from common import FURNITURE_CATS, cached_json, clean, finish_museum, museum_category, period_cap, parse_cm

API = "https://collectionapi.metmuseum.org/public/collection"
CREDIT = "The Metropolitan Museum of Art · CC0"

TITLE_TERMS = ["chair", "armchair", "side chair", "sofa", "settee", "couch", "daybed", "table",
               "desk", "secretary", "cabinet", "chest", "commode", "cupboard", "wardrobe",
               "sideboard", "bookcase", "bed", "bedstead", "cradle", "stool", "bench", "mirror",
               "looking glass", "lamp", "chandelier", "candelabrum", "candelabra", "candlestick",
               "sconce", "lantern", "screen", "clock", "vase", "urn", "stand", "throne", "seat"]
# free-text pass for departments where titles are less regular / non-Western material
BROAD_DEPTS = [5, 6, 10, 13, 14, 17, 7, 21, 15]
BROAD_TERMS = ["furniture", "chair", "table", "stool", "cabinet", "chest", "bed", "lamp", "seat"]

MODERN_TERMS = ["chair", "armchair", "table", "desk", "cabinet", "sofa", "stool", "bench",
                "lamp", "mirror", "clock", "vase", "furniture"]
ANCIENT_JUNK = re.compile(r"\b(offering|votive|canopic|embalm\w*|funerary|coffin|sarcophag\w+|"
                          r"tomb|shrine|pot stand|terracotta stand|headrest|amulet|weight)\b", re.I)

BAD_DEPT = {"Drawings and Prints", "Photographs", "The Costume Institute", "The Libraries",
            "Musical Instruments", "Arms and Armor", "European Paintings"}
ANCIENT = {"Greek and Roman Art", "Egyptian Art", "Ancient West Asian Art", "Ancient Near Eastern Art"}
BAD_CLASS = re.compile(r"drawings|prints|photograph|textiles|paintings|books|miniatures|"
                       r"codices|manuscripts|costume|jewelry|coins|medals|ephemera|negatives", re.I)


def search(key, params, max_results):
    ids, offset = [], 0
    while offset < max_results:
        d = cached_json("met", f"search/{key}_{offset}", f"{API}/v1.1/search",
                        params={**params, "hasImages": "true", "limit": 500, "offset": offset},
                        ok404=True)
        page = (d or {}).get("objectIDs") or []
        ids += page
        if len(page) < 500:
            break
        offset += 500
    return ids


def normalise(o):
    if not o or not o.get("isPublicDomain") or not o.get("primaryImageSmall"):
        return None
    dept = o.get("department") or ""
    cls = o.get("classification") or ""
    if dept in BAD_DEPT or BAD_CLASS.search(cls):
        return None
    name, title = clean(o.get("objectName")), clean(o.get("title"))
    cat = museum_category(name, title)
    if not cat:
        return None
    medium = clean(o.get("medium"))
    if cat in ("lighting", "mirror") and dept in ANCIENT:
        return None                               # terracotta oil lamps, bronze disc mirrors
    if cat == "mirror" and (dept in ("Asian Art", "Islamic Art") or (medium or "").lower().startswith("bronze")):
        return None
    if cat == "other" and (dept == "Asian Art" or "screen" in cls.lower() and "paint" in (medium or "").lower()):
        return None                               # painted folding screens are paintings
    w = h = d = None
    for m in o.get("measurements") or []:
        em = m.get("elementMeasurements") or {}
        if em.get("Height") or em.get("Width"):
            h, w, d = em.get("Height"), em.get("Width"), em.get("Depth")
            break
    dims = clean(o.get("dimensions"))
    if w is None and h is None:
        w, h, d = parse_cm(dims)
    known = [x for x in (w, h, d) if x]
    if cat in FURNITURE_CATS and known and max(known) < 22:
        return None                               # dollhouse / model furniture
    if dept in ANCIENT or dept in ("Medieval Art", "Ancient Near Eastern Art"):
        if ANCIENT_JUNK.search(f"{name} {title}"):
            return None
        if cat in FURNITURE_CATS and (not known or max(known) < 30):
            return None                           # votive / model furniture, small stands
    if cat == "lighting":                          # clay oil lamps of any period
        early = isinstance(o.get("objectBeginDate"), int) and o["objectBeginDate"] < 1600
        if (known and max(known) < 14) or (early and re.search(
                r"terracotta|earthenware|clay|pottery|stonepaste|ceramic", medium or "", re.I)):
            return None
    year = o.get("objectBeginDate")
    date = clean(o.get("objectDate"))
    if not isinstance(year, int) or (year == 0 and not date):
        year = None
    origin = clean(o.get("culture")) or clean(o.get("country")) or clean(o.get("artistNationality"))
    r3 = lambda x: round(float(x), 1) if x else None
    return {
        "id": f"met-{o['objectID']}", "source": "met", "title": title or name,
        "maker": clean(o.get("artistDisplayName")), "date": date, "year": year,
        "category": cat, "category_raw": " / ".join(x for x in (name, clean(cls)) if x) or None,
        "materials": medium, "origin": origin, "dims": dims,
        "width_cm": r3(w), "height_cm": r3(h), "depth_cm": r3(d), "credit": CREDIT,
        "url": o.get("objectURL") or f"https://www.metmuseum.org/art/collection/search/{o['objectID']}",
        "_img": o["primaryImageSmall"], "_sub": dept,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=1130)
    ap.add_argument("--per-term", type=int, default=2500)
    args = ap.parse_args()

    ids = []
    for t in tqdm(TITLE_TERMS, desc="met title search"):
        ids += search(f"title_{t.replace(' ', '-')}", {"q": t, "title": "true"}, args.per_term)
    for dep in tqdm(BROAD_DEPTS, desc="met dept search"):
        for t in BROAD_TERMS:
            ids += search(f"dept{dep}_{t}", {"q": t, "departmentId": dep}, 500)
    # public-domain 20th-century pieces are scarce at the Met: look for them explicitly
    for t in MODERN_TERMS:
        ids += search(f"modern_{t}", {"q": t, "dateBegin": 1890, "dateEnd": 1975}, 500)
    ids = list(dict.fromkeys(ids))
    print("met: object ids to inspect:", len(ids))

    def fetch(oid):
        return cached_json("met", f"obj/{oid % 100:02d}/{oid}", f"{API}/v1/objects/{oid}")

    with ThreadPoolExecutor(8) as ex:
        objs = list(tqdm(ex.map(fetch, ids), total=len(ids), desc="met objects"))
    print("met: objects fetched:", sum(o is not None for o in objs), "missing:", sum(o is None for o in objs))
    cands = [r for r in map(normalise, objs) if r]
    # caps count candidates *before* image download; roughly a third of the Met's furniture
    # photographs are black-and-white and get rejected, hence the generous numbers
    finish_museum("met", cands, args.target, bucket_cap=period_cap(2.0),
                  cat_caps={"object": 130, "other": 100, "lighting": 220, "mirror": 90,
                            "chair": 380, "table": 290, "storage": 300})


if __name__ == "__main__":
    main()
