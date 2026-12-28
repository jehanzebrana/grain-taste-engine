"""SigLIP 2 text-tower embeddings for a vocabulary file (one phrase per line).

  python pipeline/embed_text.py phrases.txt out.npy [--template "{}"]
Writes L2-normalised float32 [n_phrases, 768] plus out.json (the phrases, in row order).
The vectors live in the same space as data/emb/siglip2.npy (cosine = dot product).
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from transformers import AutoModel, AutoTokenizer

MODEL = "google/siglip2-base-patch16-256"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("phrases")
    ap.add_argument("out")
    ap.add_argument("--template", default="{}", help='e.g. "a photo of {} furniture"')
    ap.add_argument("--batch-size", type=int, default=64)
    args = ap.parse_args()
    phrases = [l.strip() for l in Path(args.phrases).read_text(encoding="utf-8").splitlines() if l.strip()]
    tok = AutoTokenizer.from_pretrained(MODEL)
    model = AutoModel.from_pretrained(MODEL).eval()
    out = []
    with torch.inference_mode():
        for s in range(0, len(phrases), args.batch_size):
            # SigLIP was trained on lower-cased text padded to exactly 64 tokens
            texts = [args.template.format(p).lower() for p in phrases[s:s + args.batch_size]]
            inputs = tok(texts, padding="max_length", max_length=64, truncation=True, return_tensors="pt")
            f = model.get_text_features(**inputs)
            f = f if isinstance(f, torch.Tensor) else f.pooler_output
            out.append(torch.nn.functional.normalize(f.float(), dim=-1).numpy().astype(np.float32))
    arr = np.concatenate(out)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    np.save(args.out, arr)
    Path(args.out).with_suffix(".json").write_text(json.dumps(phrases, ensure_ascii=False), encoding="utf-8")
    print("saved", arr.shape, "->", args.out)


if __name__ == "__main__":
    main()
