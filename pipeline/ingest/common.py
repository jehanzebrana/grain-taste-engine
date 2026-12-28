"""Shared helpers for the ingestion scripts.

Layout
  data/raw/cache/<source>/...   cached API responses (resumable)
  data/raw/<source>.jsonl       normalised records for one source (image already saved)
  data/raw/img/<id>.jpg         working copy, long side <= 640, JPEG q90 (embedded)
  public/img/<id>.webp          web thumbnail, long side <= 512
  data/catalog.jsonl            merged + de-duplicated catalog (build_catalog.py)
"""
from __future__ import annotations

import io
import json
import re
import threading
import time
from pathlib import Path

import requests
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 300_000_000

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
RAW = DATA / "raw"
CACHE = RAW / "cache"
RAW_IMG = RAW / "img"
WEB_IMG = ROOT / "public" / "img"
for _p in (CACHE, RAW_IMG, WEB_IMG):
    _p.mkdir(parents=True, exist_ok=True)

USER_AGENT = "taste-demo/0.1"
RAW_LONG, WEB_LONG = 640, 512
JPEG_Q, WEBP_Q = 90, 86   # q86 @512px averages ~18-20 KB here (q70 gives ~11 KB)
MIN_LONG, MAX_ASPECT = 300, 2.6

CATEGORIES = ["chair", "sofa", "table", "desk", "storage", "bed", "stool", "bench",
              "lighting", "mirror", "object", "rug", "other"]
KEYS = ["id", "source", "title", "maker", "date", "year", "category", "category_raw",
        "materials", "origin", "dims", "width_cm", "height_cm", "depth_cm", "credit",
        "url", "w", "h"]

_local = threading.local()


def session() -> requests.Session:
    s = getattr(_local, "s", None)
    if s is None:
        s = requests.Session()
        s.headers.update({"User-Agent": USER_AGENT, "AIC-User-Agent": "taste-demo"})
        _local.s = s
    return s


def get(url: str, *, params=None, tries: int = 5, timeout: int = 40, ok404: bool = False):
    """GET with exponential backoff. Returns Response, or None on 404 (if ok404) / final failure."""
    delay = 1.5
    for i in range(tries):
        try:
            r = session().get(url, params=params, timeout=timeout)
            if r.status_code == 200:
                return r
            if r.status_code == 404 and ok404:
                return None
            if r.status_code in (400, 404):
                return None
        except requests.RequestException:
            pass
        time.sleep(delay)
        delay *= 2
    return None


def cached_json(source: str, key: str, url: str, *, params=None, ok404: bool = True):
    """Fetch JSON with an on-disk cache. A cached `null` means 'known missing'."""
    p = CACHE / source / f"{key}.json"
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            pass
    r = get(url, params=params, ok404=ok404)
    if r is None:
        return None
    try:
        data = r.json()
    except ValueError:
        return None
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


# ---------------------------------------------------------------- images

def _flatten(img: Image.Image) -> Image.Image:
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        return bg
    if img.mode in ("I;16", "I", "F"):
        img = img.point(lambda v: v / 256).convert("L") if img.mode != "F" else img.convert("L")
    return img.convert("RGB")


def _fit(img: Image.Image, long_side: int) -> Image.Image:
    w, h = img.size
    s = long_side / max(w, h)
    if s >= 1:
        return img
    return img.resize((max(1, round(w * s)), max(1, round(h * s))), Image.LANCZOS)


def image_paths(rid: str):
    return RAW_IMG / f"{rid}.jpg", WEB_IMG / f"{rid}.webp"


def save_image(rid: str, url: str):
    """Download `url`, write the working JPEG and WebP thumbnail.

    Returns (w, h) of the WebP, or None if the image failed / is tiny / extreme aspect.
    Already-saved images are reused (resumable)."""
    jp, wp = image_paths(rid)
    if jp.exists() and wp.exists():
        try:
            with Image.open(wp) as im:
                return im.size
        except Exception:
            pass
    r = None
    for u in ([url] if isinstance(url, str) else url):      # a list = fallbacks, tried in order
        r = get(u, tries=3, timeout=60)
        if r is not None:
            break
    if r is None:
        return None
    try:
        img = Image.open(io.BytesIO(r.content))
        img.draft("RGB", (RAW_LONG * 2, RAW_LONG * 2))
        img = _flatten(img)
    except Exception:
        return None
    w, h = img.size
    if max(w, h) < MIN_LONG or max(w, h) / max(1, min(w, h)) > MAX_ASPECT:
        return None
    raw = _fit(img, RAW_LONG)
    raw.save(jp, "JPEG", quality=JPEG_Q, optimize=True)
    web = _fit(raw, WEB_LONG)
    web.save(wp, "WEBP", quality=WEBP_Q, method=6)
    return web.size


def rethumb(rid: str, quality: int = WEBP_Q):
    """Re-encode the WebP thumbnail from the working JPEG. Returns (w, h)."""
    jp, wp = image_paths(rid)
    with Image.open(jp) as im:
        web = _fit(im.convert("RGB"), WEB_LONG)
        web.save(wp, "WEBP", quality=quality, method=6)
        return web.size


def is_grayscale(rid: str, tol: float = 3.0) -> bool:
    """True for black-and-white photographs (R, G and B planes practically identical)."""
    import numpy as np
    with Image.open(image_paths(rid)[0]) as im:
        a = np.asarray(im.convert("RGB").resize((64, 64)), dtype=np.int16)
    return float(np.abs(a[..., 0] - a[..., 1]).mean() + np.abs(a[..., 1] - a[..., 2]).mean()) < tol


def drop_image(rid: str):
    for p in image_paths(rid):
        p.unlink(missing_ok=True)


# ---------------------------------------------------------------- text helpers

def clean(s):
    if s is None:
        return None
    s = re.sub(r"<[^>]+>", "", str(s))
    s = re.sub(r"\s+", " ", s).strip()
    return s or None


def century(year):
    if year is None:
        return None
    return (year - 1) // 100 + 1 if year > 0 else -((-year) // 100 + 1)


def century_label(c):
    if c is None:
        return "unknown"
    n = abs(c)
    suf = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf} c." if c > 0 else f"{n}{suf} c. BCE"


def parse_cm(dims: str | None):
    """Best-effort H x W x D (cm) from a museum dimension string. Returns (w, h, d)."""
    if not dims:
        return None, None, None
    m = re.search(r"(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)(?:\s*[x×]\s*(\d+(?:\.\d+)?))?\s*cm", dims)
    if not m:
        return None, None, None
    h, w, d = (float(x) if x else None for x in m.groups())
    return w, h, d


# ---------------------------------------------------------------- museum categoriser

_EXCLUDE = re.compile(
    r"\b(fragments?|fragmentary|elements?|designs?|drawings?|sketch(?:es)?|prints?|engraving|"
    r"etching|photographs?|models?|maquette|miniatures?|doll'?s?|dollhouse|toys?|samples?|hardware|"
    r"mounts?|handles?|escutcheons?|keys?|locks?|hinges?|finials?|plaques?|tiles?|reliefs?|"
    r"period rooms?|room from|panell?ing|boiserie|doorway|chimneypiece|mantel(?:piece)?|overmantel|"
    r"hangings?|curtains?|valances?|coverlets?|quilts?|carpets?|tapestr(?:y|ies)|"
    r"paintings?|books?|pieces|accessor(?:y|ies)|offerings?|votive|racks?|trade cards?|advertisements?|catalogues?|posters?|slides?|"
    r"upholstery|cushions?|pillows?|slipcovers?|shades?|parts?|sections?|"
    r"legs?|rails?|splats?|crests?|stretchers?|aprons?|friezes?|pediments?|cornices?|"
    r"capitals?|columns?|pilasters?|medallions?|ornaments?|appliqu[eé]s?|"
    r"stained glass|windows?|wallpapers?|illustrations?|pages?|album|studies)\b|^rooms?\b",
    re.I)
_EXCLUDE_PHRASE = re.compile(
    r"(chair|seat|sofa|settee|table|bed|stool|bench|furniture|cabinet|chest|mirror|lamp|screen)[- ]"
    r"(covers?|coverings?|seats?|backs?|tops?|bases?|panels?|fronts?|ends?|strips?|frames?|cases?|"
    r"stands?|carpets?|cloths?|linen|runners?|mats?|rugs?|services?|decorations?|centerpieces?|"
    r"knife|knives|forks?|spoons?|bells?|fountains?|snuff\w*|salts?|steps?|warmers?|sheets?|"
    r"spreads?|testers?|feet|foot)\b|\b(hand|pocket|magic)[- ](mirror|lantern)|"
    r"\b(tablecloth|tableware|bedcover|bedspread|bedcurtain|oil lamp|lamp ?stand|lampstand|"
    r"mirror[- ]?back|choir screen|rood screen|incense|altar|top for|figures?|statuettes?|holding|carrying)\b|"
    r"\((base|top|lid|cover|stand)\)", re.I)

# (category, regex) evaluated in order on the object name / classification text
_RULES = [
    ("other", r"\b(clocks?|pendule|regulator|cartel)\b"),
    ("other", r"\b((fire|pole|folding|cheval)[- ]?screens?|firescreens?|screens?|paravent)\b"),
    ("lighting", r"\b(lamps?|chandeliers?|candelabr(?:um|a|as)|candlesticks?|sconces?|lanterns?|"
                 r"torch[eè]res?|girandoles?|wall[- ]lights?|lusters?|lustres?|lighting|"
                 r"electrolier|gasolier|chamberstick|candle ?brackets?|candle ?holders?|candelabrums)\b"),
    ("mirror", r"\b(mirrors?|looking[- ]glass(?:es)?|pier[- ]glass|dressing[- ]glass|"
               r"overmantel mirror|trumeau)\b"),
    ("desk", r"\b(desks?|secretar(?:y|ies)|secr[eé]taires?|bureaus?|bureaux?|escritoires?|"
             r"writing[- ](?:table|cabinet|box)|davenport|bonheur[- ]du[- ]jour|scriptor)\b"),
    ("table", r"\b(tables?|consoles?|gu[eé]ridons?|candlestands?|stands?|pedestals?|"
              r"washstands?|lowboys?|tabouret table|teapoy)\b"),
    ("storage", r"\b(cabinets?|chests?|commodes?|cupboards?|wardrobes?|armoires?|sideboards?|"
                r"bookcases?|dressers?|highboys?|chest[- ]on[- ]chest|coffers?|casson[ei]|"
                r"credenzas?|buffets?|dressoirs?|kast|cellarettes?|[eé]tag[eè]res?|shel(?:f|ves)|shelving|tallboys?|"
                r"kas|schrank|vitrines?|chiffoniers?|linen press|tansu|whatnot|encoignures?|"
                r"corner cupboard|trunks?)\b"),
    ("sofa", r"\b(sofas?|settees?|couch(?:es)?|daybeds?|day[- ]beds?|canap[eé]s?|"
             r"chaise[- ]longues?|r[eé]camier|love ?seats?|lit de repos|divans?|m[eé]ridienne|"
             r"t[eê]te-[aà]-t[eê]te|confidante?|kline)\b"),
    ("bench", r"\b(bench(?:es)?|settles?|banquettes?|window[- ]seats?|pews?)\b"),
    ("stool", r"\b(stools?|footstools?|tabourets?|ottomans?|pouf(?:fe)?s?|hassocks?|taboret)\b"),
    ("chair", r"\b(chairs?|armchairs?|fauteuils?|berg[eè]res?|rockers?|thrones?|"
              r"seat(?:ing)?|chaises?|sgabell[oi]|klismos|side[- ]chairs?)\b"),
    ("bed", r"\b(beds?|bedsteads?|cradles?|cribs?|four[- ]poster)\b"),
    ("object", r"\b(vases?|urns?|jardini[eè]res?|ewers?|vessels?|amphora|jars?|pitchers?|"
               r"cachepots?|bottles?|centerpieces?)\b"),
]
_RULES = [(c, re.compile(p, re.I)) for c, p in _RULES]


def museum_category(name: str | None, title: str | None = None, extra: str | None = None):
    """Map museum object name / title to a catalog category, or None to reject.

    `name` is the curatorial object name (preferred); `title` is checked for exclusions
    and used as a fallback; `extra` is a classification string used only as last resort."""
    name, title = (name or "").strip(), (title or "").strip()
    for text in (name, title):
        if text and (_EXCLUDE.search(text) or _EXCLUDE_PHRASE.search(text)):
            return None
    for text in (name, title, extra or ""):
        if not text:
            continue
        cat = _head_category(text)
        if cat:
            return cat
        if text is name and name:
            # an explicit object name that matches nothing is not furniture
            # (e.g. "Teapot", "Snuffbox") -> do not fall back to free text title
            return None
    return None


_LEAD = re.compile(r"^\s*((one|two|three|four|six|eight|\d+|a|an|the|part)\s+)*"
                   r"((of|from)\s+(a\s+)?)?((pair|set|suite|group|garniture)\s+of\s+"
                   r"((two|three|four|five|six|eight|ten|twelve|\d+)\s+)?)?", re.I)
_PREP = re.compile(r"[,;:(\[]|\s(on|with|and|from|in|of|for|by|made|depicting|showing)\s", re.I)


def _head_category(text: str):
    """English puts the head noun last ("table lamp", "sofa table", "dressing-table mirror"):
    look at the phrase before the first preposition and take the right-most match."""
    text = _LEAD.sub("", text, count=1)
    m = _PREP.search(text)
    head = text[:m.start()] if m else text
    best = None
    for i, (cat, rx) in enumerate(_RULES):
        for mm in rx.finditer(head):
            k = (mm.end(), -i)
            if best is None or k > best[0]:
                best = (k, cat)
    return best[1] if best else None


# ---------------------------------------------------------------- selection

def balanced_order(cands, bucket_key, sub_key=None, bucket_cap=None, cat_caps=None):
    """Round-robin over buckets (e.g. category x century) so that no bucket dominates.

    Within a bucket, items are interleaved by `sub_key` (e.g. department / culture).
    Yields candidates in priority order; callers stop when their target is reached."""
    from collections import defaultdict, deque
    buckets = defaultdict(lambda: defaultdict(deque))
    for c in cands:
        buckets[bucket_key(c)][sub_key(c) if sub_key else None].append(c)
    queues = {}
    for b, subs in buckets.items():
        q, subq = [], [subs[k] for k in sorted(subs, key=lambda k: str(k))]
        while any(subq):
            for s in subq:
                if s:
                    q.append(s.popleft())
        cap = bucket_cap(b) if callable(bucket_cap) else bucket_cap
        queues[b] = deque(q[:cap] if cap else q)
    cat_count = defaultdict(int)
    order = sorted(queues, key=lambda b: str(b))
    while any(queues.values()):
        for b in order:
            q = queues[b]
            if not q:
                continue
            c = q.popleft()
            cat = c.get("category")
            if cat_caps and cat in cat_caps and cat_count[cat] >= cat_caps[cat]:
                q.clear()
                continue
            cat_count[cat] += 1
            yield c


def write_jsonl(path: Path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps({k: r.get(k) for k in KEYS}, ensure_ascii=False) + "\n")
    tmp.replace(path)


def read_jsonl(path: Path):
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def download_until(ordered, target, image_url, workers=8, label="", reject=None, rejected=None):
    """Download images for candidates in priority order until `target` succeed.

    Each successful candidate dict gets `px` = (w, h) of the thumbnail. Returns the list of successful records, in order."""
    from concurrent.futures import ThreadPoolExecutor
    from tqdm import tqdm
    ordered = list(ordered)
    out, i = [], 0
    bar = tqdm(total=target, desc=f"{label} images")
    with ThreadPoolExecutor(workers) as ex:
        while len(out) < target and i < len(ordered):
            batch = ordered[i:i + max(workers * 4, min(200, target - len(out)))]
            i += len(batch)
            for c, size in zip(batch, ex.map(lambda c: save_image(c["id"], image_url(c)), batch)):
                if size and reject and reject(c["id"]):
                    rejected.add(c["id"])
                    drop_image(c["id"])
                    continue
                if size and len(out) < target:
                    c["px"] = size
                    out.append(c)
                    bar.update(1)
                elif size:
                    drop_image(c["id"])
    bar.close()
    return out


FURNITURE_CATS = {"chair", "sofa", "table", "desk", "storage", "bed", "stool", "bench"}


def period_cap(scale=1.0):
    """Cap for a (category, century) bucket: generous for the 17th-20th c., tight for antiquity,
    so the museum sets are neither 1,000 Georgian chairs nor dominated by ancient vessels."""
    def cap(bucket):
        c = bucket[1]
        base = (20 if c is None else 8 if c < 1 else 14 if c < 15 else 40 if c < 17
                else 60 if c == 17 else 80 if c == 18 else 120)
        return max(1, round(base * scale))
    return cap


def finish_museum(source, cands, target, *, bucket_cap, cat_caps, workers=8, keep_gray=False):
    """Shared tail of the museum scripts: metadata de-dup -> balanced order -> images -> jsonl.

    Candidates are normalised records plus `_img` (image URL) and `_sub` (department/culture,
    used to interleave within a category x century bucket)."""
    from collections import Counter
    seen, uniq = set(), []
    for c in cands:
        k = ((c["title"] or "").lower(), c["maker"], c["date"], (c["materials"] or "").lower())
        if k in seen or c["id"] in seen:
            continue
        seen.update((k, c["id"]))
        uniq.append(c)
    print(f"{source}: {len(cands)} candidates -> {len(uniq)} after metadata de-dup")
    print("  available by category:", dict(Counter(c["category"] for c in uniq)))
    ordered = list(balanced_order(
        uniq, bucket_key=lambda c: (c["category"], century(c["year"])),
        sub_key=lambda c: c.get("_sub"), bucket_cap=bucket_cap, cat_caps=cat_caps))
    # old black-and-white record photographs would cluster by photo style, not by design:
    # skip them (remembered in rejected_gray.txt so re-runs do not download them again)
    gray_file = RAW / "rejected_gray.txt"
    gray = set(gray_file.read_text(encoding="utf-8").split()) if gray_file.exists() else set()
    ordered = [c for c in ordered if c["id"] not in gray]
    got = download_until(ordered, target, lambda c: c["_img"], workers=workers, label=source,
                         reject=is_grayscale if not keep_gray else None, rejected=gray)
    gray_file.write_text("\n".join(sorted(gray)), encoding="utf-8")
    for c in got:
        c["w"], c["h"] = c["px"]
    write_jsonl(RAW / f"{source}.jsonl", got)
    print(f"{source}: wrote {len(got)} records")
    print("  by category:", dict(Counter(c["category"] for c in got)))
    print("  by century:", dict(sorted(Counter(century_label(century(c["year"])) for c in got).items())))
    return got
