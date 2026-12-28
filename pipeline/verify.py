"""Consistency check: catalog rows == embedding rows == webp files; prints a summary.

  python pipeline/verify.py
"""
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
KEYS = ["id", "source", "title", "maker", "date", "year", "category", "category_raw", "materials",
        "origin", "dims", "width_cm", "height_cm", "depth_cm", "credit", "url", "w", "h"]
CATS = {"chair", "sofa", "table", "desk", "storage", "bed", "stool", "bench", "lighting", "mirror",
        "object", "rug", "other"}

rows = [json.loads(l) for l in (ROOT / "data/catalog.jsonl").open(encoding="utf-8") if l.strip()]
ids = [r["id"] for r in rows]
ok = True


def check(cond, msg):
    global ok
    print(("ok   " if cond else "FAIL ") + msg)
    ok &= bool(cond)


check(len(set(ids)) == len(ids), f"{len(ids)} catalog rows, ids unique")
check(all(list(r) == KEYS for r in rows), "every row has exactly the expected keys")
check(all(r["category"] in CATS and r["source"] in ("met", "aic", "cma", "abo") for r in rows), "categories / sources valid")
check(all(r["title"] and r["url"] and r["credit"] and r["w"] and r["h"] for r in rows), "title/url/credit/w/h present")
webp = {p.stem for p in (ROOT / "public/img").glob("*.webp")}
jpg = {p.stem for p in (ROOT / "data/raw/img").glob("*.jpg")}
check(webp == set(ids), f"public/img has exactly the catalog ids ({len(webp)} webp)")
check(set(ids) <= jpg, f"data/raw/img has every catalog id ({len(jpg)} jpg)")
emb_ids = json.loads((ROOT / "data/emb/ids.json").read_text(encoding="utf-8"))
check(emb_ids == ids, "data/emb/ids.json matches catalog order")
for name, dim in (("siglip2", 768), ("dinov2", 768), ("clip", 512)):
    a = np.load(ROOT / f"data/emb/{name}.npy")
    check(a.shape == (len(ids), dim) and a.dtype == np.float32
          and np.allclose(np.linalg.norm(a, axis=1), 1, atol=1e-4) and np.isfinite(a).all(),
          f"{name}.npy shape {a.shape} {a.dtype}, L2-normalised")
size = sum(p.stat().st_size for p in (ROOT / "public/img").glob("*.webp"))
check(size < 85e6, f"public/img total {size / 1e6:.1f} MB (< 85), avg {size / max(1, len(webp)) / 1024:.1f} KB")
print("by source:", dict(Counter(r["source"] for r in rows)))
print("by category:", dict(Counter(r["category"] for r in rows).most_common()))
print(json.dumps(json.loads((ROOT / "data/emb/timing.json").read_text()), indent=1))
sys.exit(0 if ok else 1)
