"""Cleveland Museum of Art (CC0) -> data/raw/cma.jsonl

Run:  python pipeline/ingest/cma.py [--target 410]
"""
from __future__ import annotations

import argparse
import re

from common import FURNITURE_CATS, cached_json, clean, finish_museum, museum_category, period_cap, parse_cm

API = "https://openaccess-api.clevelandart.org/api/artworks/"
CREDIT = "The Cleveland Museum of Art · CC0"
FURN = "Furniture and woodwork"
OBJECT_TYPES = {FURN, "Lamp", "Metalwork", "Glass", "Ceramic", "Silver", "Enamel", "Lacquer",
                "Vessels", "Jade", "Stone", "Clock", "Time-keeping"}
TERMS = ["lamp", "chandelier", "candelabrum", "candelabra", "candlestick", "sconce", "lantern",
         "mirror", "clock", "screen", "vase", "urn", "chair", "table", "stool", "cabinet",
         "chest", "desk", "bench", "bed", "sofa", "settee", "throne", "stand"]


def fetch(key, **params):
    out, skip = [], 0
    while True:
        d = cached_json("cma", f"search/{key}_{skip}", API,
                        params={**params, "has_image": 1, "cc0": 1, "limit": 500, "skip": skip})
        rows = (d or {}).get("data") or []
        out += rows
        if len(rows) < 500 or skip >= 1500:
            break
        skip += 500
    return out


def normalise(a):
    img = ((a.get("images") or {}).get("web") or {}).get("url")
    typ = a.get("type")
    if not img or a.get("share_license_status") != "CC0" or typ not in OBJECT_TYPES:
        return None
    title = clean(a.get("title"))
    cat = museum_category(None, title)
    if cat is None:
        return None
    year = a.get("creation_date_earliest")
    if typ != FURN:
        if cat in FURNITURE_CATS:
            return None                      # "Table" ceramics etc.: furniture must be typed so
        if cat == "mirror" or (cat == "lighting" and typ != "Lamp" and (year is None or year < 1300)):
            return None                      # bronze disc mirrors, ancient oil lamps
        if cat == "lighting" and typ == "Lamp" and (year is None or year < 1000):
            return None
        if cat == "other" and typ not in ("Clock", "Time-keeping", "Metalwork", "Lacquer"):
            return None
    dims = a.get("dimensions") or {}
    d0 = dims.get("overall") or next(iter(dims.values()), {}) or {}
    cm = lambda k: round(d0[k] * 100, 1) if isinstance(d0.get(k), (int, float)) and d0[k] else None
    w, h, d = cm("width"), cm("height"), cm("depth")
    meas = clean(a.get("measurements"))
    if w is None and h is None:
        w, h, d = parse_cm(meas)
    known = [x for x in (w, h, d) if x]
    if cat in FURNITURE_CATS and known and max(known) < 22:
        return None
    makers = [clean(re.sub(r"\s*\(.*$", "", c.get("description") or "")) for c in a.get("creators") or []]
    makers = [m for m in makers if m]
    culture = a.get("culture") or []
    return {
        "id": f"cma-{a['id']}", "source": "cma", "title": title,
        "maker": makers[0] if makers else None, "date": clean(a.get("creation_date")),
        "year": year if isinstance(year, int) else None, "category": cat,
        "category_raw": " / ".join(x for x in (typ, clean(a.get("collection"))) if x) or None,
        "materials": clean(a.get("technique")), "origin": clean(culture[0]) if culture else None,
        "dims": meas, "width_cm": w, "height_cm": h, "depth_cm": d, "credit": CREDIT,
        "url": a.get("url") or f"https://www.clevelandart.org/art/{a.get('accession_number')}",
        "_img": img, "_sub": a.get("department"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=410)
    args = ap.parse_args()
    rows = fetch("furniture", type=FURN) + fetch("lamp_type", type="Lamp")
    for t in TERMS:
        rows += fetch(f"q_{t}", q=t)
    rows = list({r["id"]: r for r in rows}.values())
    print("cma: artworks inspected:", len(rows))
    cands = [r for r in map(normalise, rows) if r]
    finish_museum("cma", cands, args.target, bucket_cap=period_cap(0.6),
                  cat_caps={"object": 70, "other": 30, "lighting": 70}, workers=6)


if __name__ == "__main__":
    main()
