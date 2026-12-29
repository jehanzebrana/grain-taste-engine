"""Art Institute of Chicago (CC0, public-domain works only) -> data/raw/aic.jsonl

Run:  python pipeline/ingest/aic.py [--target 360]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re

from common import FURNITURE_CATS, cached_json, clean, finish_museum, museum_category, period_cap

API = "https://api.artic.edu/api/v1/artworks/search"
IIIF = "https://www.artic.edu/iiif/2/{}/full/{}/0/default.jpg"
CREDIT = "Art Institute of Chicago · CC0"
FIELDS = ("id,title,artist_title,date_display,date_start,medium_display,place_of_origin,"
          "dimensions,dimensions_detail,image_id,classification_title,classification_titles,"
          "artwork_type_title,department_title,is_public_domain")
OBJECT_TYPES = ["Furniture", "Furnishings", "Decorative Arts", "Metalwork", "Glass", "Ceramics",
                "Vessel"]
TERMS = ["lamp", "chandelier", "candelabrum", "candelabra", "candlestick", "sconce", "lantern",
         "mirror", "clock", "screen", "vase", "urn", "chair", "table", "stool", "cabinet",
         "chest", "desk", "bench", "bed", "sofa", "settee"]


def search(types, q=None, max_results=1000):
    out, page = [], 1
    while len(out) < max_results:
        body = {"query": {"bool": {"filter": [
            {"term": {"is_public_domain": True}},
            {"exists": {"field": "image_id"}},
            {"terms": {"artwork_type_title.keyword": types}}]}}}
        if q:
            body["query"]["bool"]["must"] = [{"multi_match": {
                "query": q, "fields": ["title", "classification_titles"]}}]
        key = hashlib.md5(json.dumps([types, q, page]).encode()).hexdigest()[:16]
        d = cached_json("aic", f"search/{key}", API, params={
            "params": json.dumps(body), "fields": FIELDS, "limit": 100, "page": page})
        rows = (d or {}).get("data") or []
        out += rows
        if len(rows) < 100:
            break
        page += 1
    return out



CENTURY = re.compile(r"(\d{1,2})(?:st|nd|rd|th)(?:\s*(?:-|\u2013|/|to|or)\s*(?:early |mid-?|late )?\d{1,2}(?:st|nd|rd|th))?[ -]century", re.I)


def reconcile_year(date_text, year):
    """Trust the century written in the display date when the API's start year contradicts it.

    A few records carry a start year far from their own date text ("17th century" with 1800,
    "12th century" with 12). For a span such as "4th-6th century" the first century counts.
    BCE dates and texts without a century are left as given.
    """
    text = date_text or ""
    if re.search(r"B\.?C|BCE", text):
        return year
    m = CENTURY.search(text)
    if not m:
        return year
    start = (int(m.group(1)) - 1) * 100
    return year if year is not None and start - 50 <= year <= start + 150 else start


def normalise(a):
    if not a.get("is_public_domain") or not a.get("image_id"):
        return None
    title = clean(a.get("title"))
    classes = [c.lower() for c in a.get("classification_titles") or []]
    typ = a.get("artwork_type_title")
    cls = clean(a.get("classification_title"))
    cat = museum_category(None, title, cls)
    if cat is None and typ == "Furniture":
        if "case furniture" in classes:
            cat = "storage"
        elif "seating" in classes:
            cat = "chair"
    if cat is None:
        return None
    if typ not in ("Furniture", "Furnishings") and cat in FURNITURE_CATS:
        return None      # e.g. a ceramic "table" centrepiece: furniture must be typed as such
    year = reconcile_year(a.get("date_display"), a.get("date_start"))
    if cat in ("lighting", "mirror") and (year is None or year < 1300):
        return None      # ancient oil lamps / bronze disc mirrors
    if cat == "other" and typ not in ("Furniture", "Furnishings", "Decorative Arts", "Metalwork"):
        return None
    det = (a.get("dimensions_detail") or [{}])[0] or {}
    f = lambda k: float(det[k]) if det.get(k) else None
    known = [x for x in (f("width"), f("height"), f("depth")) if x]
    if cat in FURNITURE_CATS and known and max(known) < 22:
        return None
    return {
        "id": f"aic-{a['id']}", "source": "aic", "title": title,
        "maker": clean(a.get("artist_title")), "date": clean(a.get("date_display")),
        "year": year, "category": cat,
        "category_raw": " / ".join(x for x in (cls, typ) if x) or None,
        "materials": clean(a.get("medium_display")), "origin": clean(a.get("place_of_origin")),
        "dims": clean(a.get("dimensions")), "width_cm": f("width"), "height_cm": f("height"),
        "depth_cm": f("depth"), "credit": CREDIT,
        "url": f"https://www.artic.edu/artworks/{a['id']}",
        "_img": [IIIF.format(a["image_id"], s) for s in ("843,", "600,", "400,")],
        "_sub": a.get("department_title"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=360)
    args = ap.parse_args()
    rows = search(["Furniture", "Furnishings"])
    for t in TERMS:
        rows += search(OBJECT_TYPES, t, 300)
    rows = list({r["id"]: r for r in rows}.values())
    print("aic: artworks inspected:", len(rows))
    cands = [r for r in map(normalise, rows) if r]
    finish_museum("aic", cands, args.target, bucket_cap=period_cap(0.6),
                  cat_caps={"object": 40, "other": 25, "lighting": 50}, workers=4)


if __name__ == "__main__":
    main()
