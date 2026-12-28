"""
Ceiling study: how well can *any* learner predict a simulated designer's taste from k labelled
pieces, as a function of the taste space (encoder, category-centring strength, dimensionality)
and kernel? Labels are noiseless and randomly chosen, so this isolates the representation from
the interaction policy.   python pipeline/oracle.py  ->  data/lab/oracle.json
"""
import json
from pathlib import Path

import numpy as np
from sklearn.metrics import roc_auc_score

from build_index import DATA, group_centre, l2, load_catalog, load_emb, pca

rng = np.random.default_rng(0)
cat = load_catalog()
n = len(cat)
P = json.loads((DATA / "sim" / "personas.json").read_text())
U = np.fromfile(DATA / "sim" / "util.f32", dtype=np.float32).reshape(len(P), n)
cats = [c["category"] for c in cat]
glob = ["all"] * n


def space(model: str, alpha: float, d: int) -> np.ndarray:
    e = load_emb(model)
    x = group_centre(e, glob)
    if alpha > 0:
        x = (1 - alpha) * x + alpha * group_centre(e, cats)
    return l2(pca(x, d))


def gp_auc(X, y, tr, te, ls, lin, noise=0.35):
    def K(A, B):
        g = A @ B.T
        return lin * g + (1 - lin) * np.exp(-(2 - 2 * g) / (2 * ls * ls))
    a = np.linalg.solve(K(X[tr], X[tr]) + noise * np.eye(len(tr)), np.where(y[tr], 1.0, -1.0))
    return roc_auc_score(y[te], K(X[te], X[tr]) @ a)


kinds = ["meta", "dino", "text"]
ids = {k: [i for i, p in enumerate(P) if p["kind"] == k][:36] for k in kinds}
splits = {(i, k): rng.permutation(n) for k in (30, 100) for i in range(len(P))}
rows = []
for model in ["siglip2", "dinov2", "clip"]:
    for alpha in ([0, 0.5, 1] if model == "siglip2" else [0]):
        for d in ([24, 48, 64, 128] if model == "siglip2" else [64]):
            X = space(model, alpha, d)
            for ls, lin in [(0.7, 0.3), (1.0, 0.3), (1.4, 0.3), (1.0, 0.0), (1.0, 1.0)]:
                row = {"model": model, "alpha": alpha, "d": d, "ls": ls, "lin": lin}
                for k in (30, 100):
                    for kind in kinds:
                        a = []
                        for i in ids[kind]:
                            y = U[i] > 0
                            perm = splits[(i, k)]
                            tr, te = perm[:k], perm[k:]
                            a.append(0.5 if y[tr].sum() == 0 else gp_auc(X, y, tr, te, ls, lin))
                        row[f"{kind}@{k}"] = round(float(np.mean(a)), 3)
                    row[f"mean@{k}"] = round(float(np.mean([row[f"{q}@{k}"] for q in kinds])), 3)
                rows.append(row)
                print(row, flush=True)
(DATA / "lab").mkdir(exist_ok=True)
(DATA / "lab" / "oracle.json").write_text(json.dumps(rows, indent=1))
