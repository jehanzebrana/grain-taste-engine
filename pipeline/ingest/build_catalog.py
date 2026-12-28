"""Merge per-source records into data/catalog.jsonl.

  python pipeline/ingest/build_catalog.py [--no-prune]
* verifies both image files of every record
* removes exact / near-duplicate images (perceptual hash), keeping the first occurrence
* deletes image files that no longer belong to a catalog record (unless --no-prune)
* prints the summary statistics
"""
from __future__ import annotations

import argparse
from collections import Counter

import imagehash
import numpy as np
from PIL import Image
from tqdm import tqdm

from common import (DATA, KEYS, CATEGORIES, RAW, RAW_IMG, WEB_IMG, century, century_label,
                    image_paths, read_jsonl, rethumb, write_jsonl)

SOURCES = ["met", "aic", "cma", "abo"]


def hashes(rid):
    with Image.open(RAW_IMG / f"{rid}.jpg") as im:
        im = im.convert("RGB")
        return (imagehash.phash(im, hash_size=8).hash.ravel(),
                imagehash.phash(im, hash_size=16).hash.ravel())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-prune", action="store_true", help="keep orphan image files")
    ap.add_argument("--webp-quality", type=int, default=0,
                    help="re-encode every public/img thumbnail from data/raw/img at this quality")
    ap.add_argument("--near8", type=int, default=2, help="max Hamming distance, 64-bit pHash")
    ap.add_argument("--near16", type=int, default=22, help="max Hamming distance, 256-bit pHash")
    args = ap.parse_args()

    rows, dropped = [], Counter()
    for s in SOURCES:
        for r in read_jsonl(RAW / f"{s}.jsonl"):
            jp, wp = image_paths(r["id"])
            if not (jp.exists() and wp.exists()):
                dropped["missing image"] += 1
                continue
            if r["category"] not in CATEGORIES or not r.get("title"):
                dropped["bad record"] += 1
                continue
            rows.append(r)
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids)), "duplicate ids"

    h8, h16 = map(np.array, zip(*[hashes(i) for i in tqdm(ids, desc="phash")]))
    keep = np.ones(len(rows), bool)
    pairs = []
    for i in range(len(rows)):
        if not keep[i]:
            continue
        d8 = (h8[i + 1:] != h8[i]).sum(1)
        d16 = (h16[i + 1:] != h16[i]).sum(1)
        for j in np.nonzero(((d8 <= args.near8) | (d16 <= args.near16)) & keep[i + 1:])[0] + i + 1:
            keep[j] = False
            pairs.append((ids[i], ids[j]))
    dropped["duplicate image"] = int((~keep).sum())
    rows = [r for r, k in zip(rows, keep) if k]
    (RAW / "duplicates.tsv").write_text("\n".join(f"{a}\t{b}" for a, b in pairs), encoding="utf-8")

    write_jsonl(DATA / "catalog.jsonl", rows)
    keep_ids = {r["id"] for r in rows}
    if not args.no_prune:
        n = 0
        for folder in (RAW_IMG, WEB_IMG):
            for p in folder.iterdir():
                if p.stem not in keep_ids:
                    p.unlink()
                    n += 1
        print("pruned orphan image files:", n)

    if args.webp_quality:
        for r in tqdm(rows, desc=f"webp q{args.webp_quality}"):
            r["w"], r["h"] = rethumb(r["id"], args.webp_quality)
        write_jsonl(DATA / "catalog.jsonl", rows)

    sizes = [(WEB_IMG / f"{i}.webp").stat().st_size for i in keep_ids]
    print(f"\ncatalog: {len(rows)} records   dropped: {dict(dropped)}")
    print("by source:  ", dict(Counter(r["source"] for r in rows)))
    print("by category:", dict(Counter(r["category"] for r in rows).most_common()))
    for s in SOURCES:
        print(f"  {s}:", dict(Counter(r["category"] for r in rows if r["source"] == s).most_common()))
    cents = Counter(century(r["year"]) for r in rows if r["source"] != "abo")
    order = sorted(cents, key=lambda c: (c is None, c if c is not None else 0))
    print("museum items by century:", {century_label(c): cents[c] for c in order})
    print(f"public/img: {sum(sizes) / 1e6:.1f} MB total, {np.mean(sizes) / 1024:.1f} KB average, "
          f"{len(list(WEB_IMG.glob('*.webp')))} webp files on disk")
    assert all(list(r) == KEYS for r in rows)


if __name__ == "__main__":
    main()
