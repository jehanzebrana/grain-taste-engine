"""
Curation pass, run after ingestion + embedding:  python pipeline/curate.py

Drops retail listings whose main image is a lifestyle scene rather than a product shot
(detected by how much of the image border is near-white), plus a manual block-list.
Rewrites data/catalog.jsonl, the embedding matrices and ids.json consistently, and removes
the orphaned thumbnails. The uncurated catalog is kept at data/raw/catalog.uncurated.jsonl.
"""
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MIN_WHITE_BORDER = 0.7
BLOCK = {"abo-B07H5YPG8M", "abo-B07TDRXVDP"}  # brand-logo images


def white_border(path: Path) -> float:
    im = np.asarray(Image.open(path).convert("RGB")).astype(int)
    edge = np.concatenate([im[:6].reshape(-1, 3), im[-6:].reshape(-1, 3), im[:, :6].reshape(-1, 3), im[:, -6:].reshape(-1, 3)])
    return float((edge.min(1) > 238).mean())


def main():
    src = DATA / "catalog.jsonl"
    backup = DATA / "raw" / "catalog.uncurated.jsonl"
    if not backup.exists():
        shutil.copy(src, backup)
    cat = [json.loads(l) for l in src.open(encoding="utf-8")]
    keep = []
    for c in cat:
        ok = c["id"] not in BLOCK and (c["source"] != "abo" or white_border(DATA / "raw" / "img" / f"{c['id']}.jpg") >= MIN_WHITE_BORDER)
        keep.append(ok)
    keep = np.array(keep)
    print(f"keeping {keep.sum()} of {len(cat)}")
    if keep.all():
        return
    with src.open("w", encoding="utf-8", newline="\n") as f:
        for c, k in zip(cat, keep):
            if k:
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
    for m in ("siglip2", "dinov2", "clip"):
        p = DATA / "emb" / f"{m}.npy"
        e = np.load(p)
        assert len(e) == len(cat), "embeddings out of sync with catalog"
        np.save(p, e[keep])
    (DATA / "emb" / "ids.json").write_text(json.dumps([c["id"] for c, k in zip(cat, keep) if k]))
    for c, k in zip(cat, keep):
        if not k:
            (ROOT / "public" / "img" / f"{c['id']}.webp").unlink(missing_ok=True)


if __name__ == "__main__":
    main()
