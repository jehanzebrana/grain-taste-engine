"""
Offline index builder: embeddings -> taste space -> everything the online engine needs.

    python pipeline/build_index.py spaces     # candidate taste spaces  -> data/sim/space_*.f32
    python pipeline/build_index.py eval       # label-free representation metrics -> data/lab/representation.json
    python pipeline/build_index.py personas   # simulated designers (ground truth the engine never sees) -> data/sim/
    python pipeline/build_index.py export --space siglip2-cat   # -> data/index/ (what the server loads)

Design notes
------------
* The engine learns from pixels only. Metadata (maker, period, materials) is used here for two
  things and nothing else: (1) removing object-type information from the embedding, and
  (2) building evaluation ground truth that is independent of the embedding being evaluated.
* "Category residualisation": vision-language embeddings are dominated by *what* an object is
  (chair vs. table). A designer's taste should transfer across object types, so we subtract the
  per-category mean before PCA. Whether that actually helps is measured, not assumed (see `eval`).
"""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
D_TASTE = 64
RNG = np.random.default_rng(7)


def load_catalog() -> list[dict]:
    return [json.loads(line) for line in (DATA / "catalog.jsonl").open(encoding="utf-8")]


def load_emb(name: str) -> np.ndarray:
    return np.load(DATA / "emb" / f"{name}.npy").astype(np.float32)


def l2(x: np.ndarray) -> np.ndarray:
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9)


def group_centre(x: np.ndarray, groups: list[str], shrink: float = 10.0) -> np.ndarray:
    """Subtract each group's mean, shrunk toward the global mean for small groups."""
    g_mean = x.mean(0)
    out = x - g_mean
    idx = defaultdict(list)
    for i, g in enumerate(groups):
        idx[g].append(i)
    for rows in idx.values():
        mu = out[rows].mean(0) * (len(rows) / (len(rows) + shrink))
        out[rows] -= mu
    return out


def pca(x: np.ndarray, d: int) -> np.ndarray:
    x = x - x.mean(0)
    _, _, vt = np.linalg.svd(x, full_matrices=False)
    return x @ vt[:d].T


def ridge_residual(y: np.ndarray, x: np.ndarray, lam: float = 1.0) -> np.ndarray:
    """What is left of y after linearly predicting it from x (content removal, after StyleDecoupler's idea)."""
    xc, yc = x - x.mean(0), y - y.mean(0)
    w = np.linalg.solve(xc.T @ xc + lam * len(x) * np.eye(x.shape[1], dtype=np.float32) * 1e-3, xc.T @ yc)
    return yc - xc @ w


def build_spaces(cat: list[dict]) -> dict[str, np.ndarray]:
    cats = [c["category"] for c in cat]
    # Retail product shots and museum photographs differ in background and lighting; centre per (source type, category).
    dom = ["retail" if c["source"] == "abo" else "museum" for c in cat]
    cat_dom = [f"{a}|{b}" for a, b in zip(cats, dom)]
    sig, dino, clip = load_emb("siglip2"), load_emb("dinov2"), load_emb("clip")
    glob = ["all"] * len(cat)
    spaces = {
        "clip-raw": group_centre(clip, glob),
        "dinov2-raw": group_centre(dino, glob),
        "siglip2-raw": group_centre(sig, glob),
        "siglip2-cat": group_centre(sig, cats),
        "siglip2-catdom": group_centre(sig, cat_dom),
        "dinov2-catdom": group_centre(dino, cat_dom),
        "clip-catdom": group_centre(clip, cat_dom),
        "siglip2-minus-dino": ridge_residual(sig, pca(dino, 128)),
        "siglip2+dinov2-catdom": np.hstack([l2(group_centre(sig, cat_dom)), l2(group_centre(dino, cat_dom))]),
    }
    return {k: l2(pca(v, D_TASTE)).astype(np.float32) for k, v in spaces.items()}


def cmd_spaces(_):
    cat = load_catalog()
    out = DATA / "sim"
    out.mkdir(parents=True, exist_ok=True)
    spaces = build_spaces(cat)
    for name, x in spaces.items():
        x.tofile(out / f"space_{name}.f32")
    (out / "spaces.json").write_text(json.dumps({"n": len(cat), "d": D_TASTE, "names": list(spaces)}, indent=1))
    print("wrote", len(spaces), "spaces of shape", next(iter(spaces.values())).shape)


# ----------------------------------------------------------------------------------------------
# Representation metrics that need no human labels
# ----------------------------------------------------------------------------------------------

BAD_MAKER = re.compile(r"unknown|anonymous|unidentified|attributed|workshop of|^$", re.I)


def norm_maker(c: dict) -> str | None:
    m = c.get("maker")
    if not m or c["source"] == "abo" or BAD_MAKER.search(m):
        return None
    return re.sub(r"\s*\(.*?\)", "", m).strip().lower()[:60]


def rep_metrics(x: np.ndarray, cat: list[dict]) -> dict:
    n = len(cat)
    sim = x @ x.T
    np.fill_diagonal(sim, -9)
    cats = np.array([c["category"] for c in cat])
    retail = np.array([c["source"] == "abo" for c in cat])
    years = np.array([c["year"] if c.get("year") is not None else np.nan for c in cat], dtype=np.float64)
    makers = [norm_maker(c) for c in cat]
    brand = [c["maker"] if c["source"] == "abo" else None for c in cat]
    top10 = np.argsort(-sim, axis=1)[:, :10]
    out = {
        # How much the space is "about" object type / photo domain (lower = less confounded).
        "category_purity@10": float((cats[top10] == cats[:, None]).mean()),
        "domain_purity@10": float((retail[top10] == retail[:, None]).mean()),
    }

    def cross_cat_retrieval(labels: list, min_n: int, max_n: int) -> tuple[float, float, int]:
        """Mean average precision of finding same-label pieces among pieces of a *different* category."""
        counts = Counter(l for l in labels if l)
        aps, chance = [], []
        for q in range(n):
            lab = labels[q]
            if not lab or not (min_n <= counts[lab] <= max_n):
                continue
            pool = np.where(cats != cats[q])[0]
            rel = np.array([labels[j] == lab for j in pool])
            if rel.sum() == 0:
                continue
            order = np.argsort(-sim[q, pool])
            r = rel[order]
            prec = np.cumsum(r) / (np.arange(len(r)) + 1)
            aps.append(float((prec * r).sum() / r.sum()))
            chance.append(float(rel.mean()))
        return (float(np.mean(aps)) if aps else 0.0, float(np.mean(chance)) if chance else 0.0, len(aps))

    m, mc, mn = cross_cat_retrieval(makers, 3, 80)
    out["maker_xcat_mAP"], out["maker_xcat_chance"], out["maker_queries"] = m, mc, mn
    b, bc, bn = cross_cat_retrieval(brand, 15, 2000)
    out["brand_xcat_mAP"], out["brand_xcat_chance"], out["brand_queries"] = b, bc, bn

    # Period: among each museum piece's 10 nearest neighbours of a different category, share within ±25 years.
    has_year = ~np.isnan(years)
    hits, base = [], []
    yidx = np.where(has_year)[0]
    for q in yidx:
        pool = yidx[cats[yidx] != cats[q]]
        if len(pool) < 20:
            continue
        near = pool[np.argsort(-sim[q, pool])[:10]]
        hits.append(float((np.abs(years[near] - years[q]) <= 25).mean()))
        base.append(float((np.abs(years[pool] - years[q]) <= 25).mean()))
    out["period_xcat_p@10"], out["period_xcat_chance"] = float(np.mean(hits)), float(np.mean(base))
    return out


def cmd_eval(_):
    cat = load_catalog()
    res = {}
    for name, x in build_spaces(cat).items():
        res[name] = rep_metrics(x, cat)
        print(name, json.dumps({k: round(v, 3) for k, v in res[name].items()}))
    timing = json.loads((DATA / "emb" / "timing.json").read_text()) if (DATA / "emb" / "timing.json").exists() else {}
    (DATA / "lab").mkdir(exist_ok=True)
    (DATA / "lab" / "representation.json").write_text(json.dumps({"spaces": res, "timing": timing, "n": len(cat)}, indent=1))


# ----------------------------------------------------------------------------------------------
# Simulated designers
# ----------------------------------------------------------------------------------------------

MATERIALS = {
    "mahogany": r"mahogany", "walnut": r"walnut", "oak": r"\boak", "gilding": r"gilt|gilded|gold leaf",
    "lacquer": r"lacquer|japanned", "bamboo & cane": r"bamboo|cane|rattan|wicker|rush", "steel & chrome": r"steel|chrom|alumin",
    "glass": r"glass", "leather": r"leather", "marble & stone": r"marble|stone|granite", "brass & bronze": r"brass|bronze|ormolu",
    "iron": r"\biron", "pine": r"\bpine", "ebony & ebonised": r"ebony|ebonized|ebonised", "velvet & silk": r"velvet|silk|damask",
    "marquetry & inlay": r"marquetry|inlay|inlaid|mother-of-pearl", "painted wood": r"painted",
}


def attribute_sets(cat: list[dict]) -> dict[str, np.ndarray]:
    """Hidden attributes -> boolean membership. Each is one possible 'thread' of a designer's taste."""
    n = len(cat)
    sets: dict[str, np.ndarray] = {}
    years = np.array([c["year"] if c.get("year") is not None else np.nan for c in cat], dtype=np.float64)
    for lo in range(1500, 1976, 25):
        m = (years >= lo) & (years < lo + 50)
        sets[f"period {lo}-{lo + 50}"] = m
    for key, rx in MATERIALS.items():
        r = re.compile(rx, re.I)
        sets[f"material {key}"] = np.array([bool(c.get("materials") and r.search(c["materials"])) for c in cat])
    for label, field, fn in (("maker", "maker", norm_maker), ("origin", "origin", lambda c: (c.get("origin") or "").split(",")[0].strip().lower() or None)):
        vals = [fn(c) for c in cat]
        for v, k in Counter(x for x in vals if x).items():
            if k >= 12:
                sets[f"{label} {v}"] = np.array([x == v for x in vals])
    brands = [c["maker"] if c["source"] == "abo" else None for c in cat]
    for v, k in Counter(b for b in brands if b).items():
        if k >= 20:
            sets[f"brand {v}"] = np.array([b == v for b in brands])
    # Period x material conjunctions: closer to how a brief actually reads ("gilded, 18th century").
    base = list(sets.items())
    for (ka, a) in base:
        if not ka.startswith("period"):
            continue
        for (kb, b) in base:
            if kb.startswith("material") and 15 <= (a & b).sum():
                sets[f"{ka} & {kb}"] = a & b
    return {k: v for k, v in sets.items() if 20 <= v.sum() <= 0.2 * n}


TEXT_BRIEFS = [
    "a sculptural chair with flowing organic curves", "heavy dark carved wood furniture", "light blond wood furniture with clean simple lines",
    "furniture with tubular chrome steel and black leather", "ornate gilded furniture with elaborate decoration", "rustic farmhouse furniture in weathered wood",
    "a plush velvet upholstered seat in a jewel tone", "delicate furniture with slender tapered legs", "woven rattan and cane furniture",
    "glossy lacquered furniture with painted scenes", "industrial furniture of raw metal and reclaimed wood", "a marble topped table with a metal base",
    "minimal white furniture with a monolithic form", "colourful playful furniture with bold shapes", "an austere simple wooden bench or stool",
    "furniture with intricate marquetry and inlay", "a tufted leather armchair or sofa", "a glass and brass piece with art deco geometry",
    "a low lounge chair with a relaxed reclined posture", "a tall narrow cabinet with many small drawers", "a decorative lamp with a sculptural base",
    "furniture with turned spindles and a handmade look", "angular geometric furniture with strong straight lines", "soft rounded upholstered furniture in neutral linen",
]


def cmd_personas(_):
    cat = load_catalog()
    n = len(cat)
    personas, utils = [], []

    def add(kind: str, label: str, mode_scores: list[np.ndarray]):
        """Each mode score is standardised so 0 = like threshold; utility is the best mode."""
        u = np.max(np.stack(mode_scores), axis=0).astype(np.float32)
        modes = [np.where(s > 0)[0].tolist() for s in mode_scores]
        if any(len(m) < 12 for m in modes):
            return
        personas.append({"id": len(personas), "kind": kind, "label": label, "modes": modes, "liked": int((u > 0).sum())})
        utils.append(u)

    # A. Metadata personas: taste defined by attributes the engine never sees.
    # Matching pieces sit at +1, the rest at -2.5: with choice temperature 0.5 a simulated designer
    # accepts ~88% of on-taste pieces and <1% of off-taste ones (people pass on things they would
    # like far more often than they like things they would not).
    sets = attribute_sets(cat)
    keys = sorted(sets)
    print(len(keys), "attribute sets")
    for trial in range(4000):
        k = 1 if trial % 2 == 0 else int(RNG.integers(2, 4))
        pick = list(RNG.choice(len(keys), size=k, replace=False))
        ms = [sets[keys[i]] for i in pick]
        if k > 1 and any((a & b).sum() > 0.3 * min(a.sum(), b.sum()) for i, a in enumerate(ms) for b in ms[i + 1:]):
            continue
        add("meta", " + ".join(keys[i] for i in pick), [np.where(m, 1.0, -2.5) for m in ms])
        if sum(p["kind"] == "meta" for p in personas) >= 160:
            break

    # B. Cross-encoder personas: taste lives in DINOv2 space, the engine works in a SigLIP-derived space.
    cats = [c["category"] for c in cat]
    dom = ["retail" if c["source"] == "abo" else "museum" for c in cat]
    dino = l2(pca(group_centre(load_emb("dinov2"), [f"{a}|{b}" for a, b in zip(cats, dom)]), 128))

    def proto_score(emb: np.ndarray, q: np.ndarray, top: float) -> np.ndarray:
        s = emb @ q
        th = np.quantile(s, 1 - top)
        return (s - th) / (np.quantile(s, 0.998) - th)

    for trial in range(120):
        k = 1 + trial % 3
        protos = []
        while len(protos) < k:
            c = int(RNG.integers(n))
            if all(dino[c] @ dino[p] < 0.15 for p in protos):
                protos.append(c)
        add("dino", f"{k} visual prototype(s)", [proto_score(dino, dino[p], float(RNG.uniform(0.05, 0.14)) / k ** 0.5) for p in protos])

    # C. Text-brief personas scored by OpenAI CLIP (a third model family).
    import torch
    from transformers import CLIPModel, CLIPTokenizer

    tok = CLIPTokenizer.from_pretrained("openai/clip-vit-base-patch32")
    model = CLIPModel.from_pretrained("openai/clip-vit-base-patch32").eval()
    with torch.no_grad():
        t = model.get_text_features(**tok(TEXT_BRIEFS, padding=True, return_tensors="pt"))
    t = t.pooler_output if hasattr(t, "pooler_output") else t
    t = l2(t.numpy().astype(np.float32))
    clip = l2(load_emb("clip"))
    brief_scores = [proto_score(clip, q, 0.07) for q in t]
    for i, s in enumerate(brief_scores):
        add("text", TEXT_BRIEFS[i], [s])
    for trial in range(60):
        k = 2 + trial % 2
        pick = RNG.choice(len(TEXT_BRIEFS), size=k, replace=False)
        add("text", " + ".join(TEXT_BRIEFS[i] for i in pick), [brief_scores[i] for i in pick])

    out = DATA / "sim"
    out.mkdir(parents=True, exist_ok=True)
    np.stack(utils).astype(np.float32).tofile(out / "util.f32")
    (out / "personas.json").write_text(json.dumps(personas))
    print(Counter((p["kind"], len(p["modes"])) for p in personas))


# ----------------------------------------------------------------------------------------------
# Export for the online engine
# ----------------------------------------------------------------------------------------------

# label | group | prompt fragment.  Open-vocabulary descriptors used only to *describe* what was learned.
VOCAB = """
oak|material|made of pale oak wood
walnut|material|made of rich brown walnut wood
mahogany|material|made of polished red-brown mahogany
ebonised wood|material|made of black ebonised wood
pine|material|made of knotty pine wood
bamboo|material|made of bamboo
cane & rattan|material|made of woven cane or rattan
wicker|material|made of wicker
leather|material|upholstered in leather
velvet|material|upholstered in velvet
linen|material|upholstered in plain linen fabric
patterned textile|material|upholstered in a patterned woven textile
brass|material|with brass details
bronze|material|made of bronze
wrought iron|material|made of wrought iron
chrome|material|with shiny chromed steel
brushed steel|material|made of brushed steel
glass|material|with clear glass
marble|material|with marble
stone|material|made of stone
ceramic|material|made of glazed ceramic
plastic|material|made of moulded plastic
gilding|material|covered in gold gilding
lacquer|material|finished in glossy lacquer
curved|form|with sweeping curved lines
angular|form|with sharp angular lines
geometric|form|with strong geometric shapes
organic|form|with soft organic biomorphic shapes
slender|form|with thin slender legs
chunky|form|with thick chunky proportions
monolithic|form|shaped as a solid monolithic block
low-slung|form|that sits low to the ground
tall & narrow|form|that is tall and narrow
symmetrical|form|with strict formal symmetry
asymmetrical|form|with an asymmetrical shape
cantilevered|form|with a cantilevered structure
tapered legs|form|with tapered legs
turned legs|form|with lathe-turned legs and spindles
cabriole legs|form|with curved cabriole legs
rectilinear|form|built from straight rectilinear planes
rounded|form|with rounded soft edges
open frame|form|with an open airy frame
boxy|form|with a boxy cubic shape
sculptural|form|that looks like a sculpture
carved|surface|with deep hand-carved ornament
inlaid|surface|with decorative inlay and marquetry
painted|surface|with a painted surface
glossy|surface|with a high-gloss reflective finish
matte|surface|with a flat matte finish
raw & unfinished|surface|with a raw unfinished surface
weathered|surface|with a worn weathered patina
tufted|surface|with button-tufted upholstery
woven|surface|with a woven surface
smooth|surface|with smooth unadorned surfaces
ornamented|surface|covered in rich ornament
plain|surface|completely plain and undecorated
dark|colour|in a very dark colour
pale|colour|in a pale light colour
warm wood tones|colour|in warm honey wood tones
black|colour|in black
white|colour|in white
grey|colour|in grey
red|colour|in red
blue|colour|in blue
green|colour|in green
gold|colour|in gold
earthy|colour|in earthy brown and terracotta tones
colourful|colour|in bright saturated colours
minimal|character|that is minimal and restrained
opulent|character|that is opulent and luxurious
rustic|character|that is rustic and humble
industrial|character|that looks industrial
playful|character|that is playful and whimsical
austere|character|that is austere and severe
delicate|character|that is delicate and refined
robust|character|that is heavy and robust
handmade|character|that looks handmade by a craftsman
machine-made|character|that looks precisely machine-made
formal|character|that is formal and stately
casual|character|that is relaxed and casual
cosy|character|that looks soft and cosy
architectural|character|that looks architectural
futuristic|character|that looks futuristic
antique|character|that looks like an antique
"""


def parse_vocab() -> list[tuple[str, str, str]]:
    rows = [l.split("|") for l in VOCAB.strip().splitlines()]
    return [(a.strip(), b.strip(), c.strip()) for a, b, c in rows]


def siglip_text(prompts: list[str]) -> np.ndarray:
    import torch
    from transformers import AutoModel, AutoTokenizer

    name = "google/siglip2-base-patch16-256"
    tok = AutoTokenizer.from_pretrained(name)
    model = AutoModel.from_pretrained(name).eval()
    with torch.no_grad():
        t = model.get_text_features(**tok([p.lower() for p in prompts], padding="max_length", max_length=64, truncation=True, return_tensors="pt"))
    t = t.pooler_output if hasattr(t, "pooler_output") else t
    return l2(t.numpy().astype(np.float32))


def cmd_export(args):
    import umap

    cat = load_catalog()
    n = len(cat)
    x = build_spaces(cat)[args.space]
    out = DATA / "index"
    out.mkdir(parents=True, exist_ok=True)
    x.tofile(out / "emb.f32")

    # Vocabulary z-scores: image-text similarity, with the object-type effect removed, standardised per term.
    vocab = parse_vocab()
    t = siglip_text([f"a photo of a piece of furniture {frag}" for _, _, frag in vocab])
    s = l2(load_emb("siglip2")) @ t.T
    cats = [c["category"] for c in cat]
    dom = ["retail" if c["source"] == "abo" else "museum" for c in cat]
    s = group_centre(s, [f"{a}|{b}" for a, b in zip(cats, dom)])
    z = (s - s.mean(0)) / s.std(0)
    np.clip(np.round(z * 32), -127, 127).astype(np.int8).tofile(out / "vocab.i8")

    xy = umap.UMAP(n_neighbors=20, min_dist=0.25, metric="cosine", random_state=7).fit_transform(x)
    lo, hi = np.quantile(xy, 0.005, axis=0), np.quantile(xy, 0.995, axis=0)
    xy = np.clip((xy - lo) / (hi - lo), 0, 1) * 0.94 + 0.03

    def plain(key, v):
        """Source metadata uses en and em dashes freely; the product shows plain punctuation."""
        if not isinstance(v, str):
            return v
        spaced = ", " if key == "title" else " to "
        return v.replace(" \u2014 ", ", ").replace(" \u2013 ", spaced).replace("\u2014", "-").replace("\u2013", "-")

    items = []
    for i, c in enumerate(cat):
        c = {k: plain(k, v) for k, v in c.items()}
        items.append({
            "i": i, "id": c["id"], "title": c["title"], "maker": c.get("maker"), "date": c.get("date"), "year": c.get("year"),
            "category": c["category"], "materials": c.get("materials"), "origin": c.get("origin"), "dims": c.get("dims"),
            "credit": c["credit"], "url": c["url"], "img": f"/img/{c['id']}.webp", "w": c["w"], "h": c["h"],
            "x": round(float(xy[i, 0]), 4), "y": round(float(xy[i, 1]), 4), "source": c["source"],
        })
    (out / "items.json").write_text(json.dumps(items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    features = json.loads(args.features)
    meta = {"n": n, "d": D_TASTE, "space": args.space, "features": features, "vocab": [{"term": a, "group": b} for a, b, _ in vocab]}
    (out / "meta.json").write_text(json.dumps(meta, indent=1))
    print("exported", n, "items,", len(vocab), "terms, space", args.space)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("spaces").set_defaults(fn=cmd_spaces)
    sub.add_parser("eval").set_defaults(fn=cmd_eval)
    sub.add_parser("personas").set_defaults(fn=cmd_personas)
    ex = sub.add_parser("export")
    ex.add_argument("--space", default="siglip2-raw")
    ex.add_argument("--features", default='{"kind":"rff","m":256,"lengthscale":1.0,"linearShare":0,"seed":1}')
    ex.set_defaults(fn=cmd_export)
    a = ap.parse_args()
    a.fn(a)
