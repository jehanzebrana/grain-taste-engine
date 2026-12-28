"""Embed every catalog image with SigLIP 2, DINOv2 and CLIP (CPU).

  python pipeline/embed.py --model all            # or siglip2 | dinov2 | clip
Outputs (rows follow the line order of data/catalog.jsonl, L2-normalised float32):
  data/emb/siglip2.npy  data/emb/dinov2.npy  data/emb/clip.npy
  data/emb/ids.json     data/emb/timing.json
Resumable: vectors are checkpointed per model in data/emb/cache/<model>.npz keyed by id, so an
interrupted run continues where it stopped and a changed catalog only embeds the new ids.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from tqdm import tqdm
from transformers import AutoImageProcessor, AutoModel

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "data" / "catalog.jsonl"
IMG = ROOT / "data" / "raw" / "img"
EMB = ROOT / "data" / "emb"
CACHE = EMB / "cache"

MODELS = {
    "siglip2": "google/siglip2-base-patch16-256",
    "dinov2": "facebook/dinov2-base",
    "clip": "openai/clip-vit-base-patch32",
}


def as_tensor(out):
    """get_image_features returns a tensor in older transformers, a ModelOutput in newer ones."""
    return out if isinstance(out, torch.Tensor) else out.pooler_output


@torch.inference_mode()
def encode(name, model, inputs):
    if name == "dinov2":
        feats = model(**inputs).last_hidden_state[:, 0]      # CLS token after the final LayerNorm
    else:
        feats = as_tensor(model.get_image_features(**inputs))  # pooled (+projected for CLIP)
    return torch.nn.functional.normalize(feats.float(), dim=-1).cpu().numpy().astype(np.float32)


def load_cache(name):
    p = CACHE / f"{name}.npz"
    if not p.exists():
        return {}
    z = np.load(p, allow_pickle=False)
    return dict(zip(z["ids"].tolist(), z["vecs"]))


def save_cache(name, cache):
    CACHE.mkdir(parents=True, exist_ok=True)
    tmp = CACHE / f"{name}.tmp.npz"
    ids = list(cache)
    np.savez(tmp, ids=np.array(ids), vecs=np.stack([cache[i] for i in ids]).astype(np.float32))
    tmp.replace(CACHE / f"{name}.npz")


def run(name, ids, batch_size, save_every):
    cache = load_cache(name)
    todo = [i for i in ids if i not in cache]
    print(f"[{name}] {len(ids) - len(todo)} cached, {len(todo)} to embed")
    stats = None
    if todo:
        proc = AutoImageProcessor.from_pretrained(MODELS[name])
        model = AutoModel.from_pretrained(MODELS[name]).eval()
        done, t_model, t0, last_save = 0, 0.0, time.perf_counter(), 0
        for s in tqdm(range(0, len(todo), batch_size), desc=name):
            chunk = todo[s:s + batch_size]
            imgs = [Image.open(IMG / f"{i}.jpg").convert("RGB") for i in chunk]
            inputs = proc(images=imgs, return_tensors="pt")
            t1 = time.perf_counter()
            vecs = encode(name, model, inputs)
            t_model += time.perf_counter() - t1
            cache.update(zip(chunk, vecs))
            done += len(chunk)
            if done - last_save >= save_every:
                save_cache(name, cache)
                last_save = done
        wall = time.perf_counter() - t0
        save_cache(name, cache)
        stats = {"model": MODELS[name], "dim": int(vecs.shape[1]), "images": done,
                 "images_per_sec": round(done / wall, 2),               # incl. load + preprocess
                 "images_per_sec_forward_only": round(done / t_model, 2),
                 "batch_size": batch_size, "threads": torch.get_num_threads(), "device": "cpu"}
        del model
    arr = np.stack([cache[i] for i in ids]).astype(np.float32)
    assert np.allclose(np.linalg.norm(arr, axis=1), 1, atol=1e-4)
    np.save(EMB / f"{name}.npy", arr)
    print(f"[{name}] saved {arr.shape} -> {EMB / (name + '.npy')}")
    return stats, arr.shape[1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", choices=[*MODELS, "all"], default="all")
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--save-every", type=int, default=400)
    ap.add_argument("--limit", type=int, default=0, help="only the first N catalog rows (testing)")
    ap.add_argument("--threads", type=int, default=0)
    args = ap.parse_args()
    if args.threads:
        torch.set_num_threads(args.threads)
    EMB.mkdir(parents=True, exist_ok=True)
    ids = [json.loads(l)["id"] for l in CATALOG.open(encoding="utf-8") if l.strip()]
    if args.limit:
        ids = ids[:args.limit]
    else:
        (EMB / "ids.json").write_text(json.dumps(ids), encoding="utf-8")
    tp = EMB / "timing.json"
    timing = json.loads(tp.read_text(encoding="utf-8")) if tp.exists() else {}
    for name in (MODELS if args.model == "all" else [args.model]):
        stats, dim = run(name, ids, args.batch_size, args.save_every)
        if stats:        # keep the previous measurement when everything came from the cache
            timing[name] = stats
        elif name in timing:
            timing[name]["dim"] = dim
        if not args.limit:
            tp.write_text(json.dumps(timing, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
