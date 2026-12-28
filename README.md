# Grain — learning a designer's taste from what they react to

A working prototype of visual preference discovery for a furniture and design catalog. You react to
real pieces — pick from a moodboard, swipe, or choose between two — and the system builds a taste
profile you can inspect, edit, and browse the catalog through. Nothing in the engine knows a style
name, a period, or a material: it sees one vector per image and a log of what you did.

- **Live demo:** _add link_
- **Walkthrough video:** _add link_
- **The evidence, rendered:** the `/lab` page of the demo shows every experiment below as charts.

![The four screens: moodboard, swipe, profile, explore](docs/screens.png)

## The short version

| Question | What shipped | What it beat (top-20 precision after 60 s of simulated attention) |
|---|---|---|
| How are images represented? | SigLIP 2 image embeddings, PCA to 64-d, no category-centring | CLIP ViT-B/32, DINOv2, category-centred SigLIP 2, SigLIP 2 with DINOv2 content removed |
| How is taste modelled? | Gaussian process with an RBF kernel (256 random Fourier features), closed-form posterior | **0.34** vs Rocchio 0.27, Bayesian linear 0.18, logistic-Laplace 0.29 |
| What is shown next? | Thompson sampling (pathwise / Matheron draws) | **0.34** vs UCB 0.33, information gain 0.33, random 0.31, greedy 0.28 |
| Which interaction? | Four moodboards, then swipes; duels opt-in | moodboards 0.40, swipes 0.34, duels 0.25 |
| Several tastes at once? | Likes clustered into medoid-based facets (after PinnerSage); each facet owns an exact slice of every score | linear model finds 43% of a multi-taste person's tastes, the kernel model 50% |
| Avoiding repetitive results? | MMR re-rank with one user-facing slider | DPP re-rank (near-identical lists at matched strength; MMR is simpler) |

The shipped policy end to end reaches **0.38** P@20 after 60 s, and stays ahead of Rocchio and greedy
selection at every noise level tested (0.44 / 0.38 / 0.26 vs 0.34 / 0.27 / 0.20 for Rocchio as
simulated designers get less consistent).

These are comparisons between approaches on simulated designers, not claims about real ones — see
[Limits](#limits).

## How it works

```
OFFLINE (Python, once per image)            ONLINE (TypeScript, per request)          CLIENT (React)
images ─► SigLIP 2 ─► PCA-64 taste space     interaction log ─► GP posterior           moodboard / duel / swipe
       ─► UMAP 2-D map                       ─► Thompson draw ─► next question         live taste map
       ─► open-vocabulary descriptor scores  ─► facets (medoids) ─► profile            editable profile
       ─► items.json / emb.f32 / vocab.i8    ─► MMR re-rank ─► recommendations         catalog ranked by taste
```

**One model for every interaction.** A designer's taste is a utility function `f` over pieces with
a Gaussian-process prior. In weight space, `f(x) = φ(x)·w` with `w ~ N(0, I)`, where `φ` is a random
Fourier feature map of the image embedding. Every reaction is then a noisy *linear* observation of `w`:

| Reaction | Observation |
|---|---|
| like / pass / love | `φ(x)·w ≈ +1 / −1 / +1.6` |
| duel, a over b | `(φ(a) − φ(b))·w ≈ +1` |
| moodboard tile picked | `φ(x)·w ≈ +1` |
| moodboard tile not picked | `φ(x)·w ≈ −0.3`, very noisy — not chosen is weak evidence, but ignoring it entirely was measurably worse |

So one closed-form posterior covers all three, solved in the dual as an `n × n` Cholesky where `n`
is the number of observations (a few hundred at most) — independent of catalog size.

**The backend is stateless.** The browser owns the interaction log and sends it with every request;
the server rebuilds the posterior from scratch. That removes the session store, makes undo a matter
of deleting a line, and makes every response reproducible from its request.

**Exploration is Thompson sampling.** Each card or tile is the favourite of one plausible version of
your taste, drawn from the posterior by Matheron's rule (sample the prior, correct by the residual it
leaves on the data) in `O(n² + nm)`.

**Profiles are made of real pieces.** Positive reactions are agglomeratively clustered and each
cluster is summarised by its medoid, never an average vector. Because the posterior mean is a sum of
one term per reaction, each facet owns an exact share of every score — that is what the profile's
weight sliders scale, and how a recommendation can name the choices it came from.

**Words describe; they do not model.** Descriptors on the profile ("gilding, opulent, velvet") come
from image–text similarity against an open vocabulary of 84 material, form, surface, colour and
character terms, standardised per term. They are used to label facets and as optional steering
nudges on the prior mean. There are no style categories anywhere.

**The product measures itself.** Before each reaction the engine commits to a prediction; the share
it called correctly is shown in the session and returned by the API. The replay is free: one
Cholesky factorisation yields the posterior after every prefix of the session.

## What I evaluated

All experiments run the shipped engine code (`src/engine`) against 364 simulated designers, compared
at equal seconds of attention (assumed: 2 s per swipe, 3.5 s per duel, 2 s + 0.8 s per tile).
Hyper-parameters were tuned on half the population; results are reported on the other half
(180 designers per arm, one standard error ≈ 0.02 on P@20).

**Avoiding circular evaluation.** A simulator built on the engine's own embedding rewards the engine
for agreeing with itself. Each simulated taste is defined somewhere the engine cannot see: hidden
metadata rules (period × material, maker, origin), neighbourhoods in DINOv2 space, or written briefs
scored by OpenAI CLIP's text encoder. Simulated designers are inconsistent on purpose.

### Findings, including the ones that went against my expectations

1. **Category-centring looked right and was wrong.** Image embeddings are dominated by object type,
   so I subtracted each category's mean, expecting taste to transfer from chairs to tables. On
   label-free neighbour statistics it helped (same-maker retrieval across categories: mAP 0.10 →
   0.14). In simulated sessions it hurt (P@20 0.25 → 0.21), and with 100 labels a kernel model
   predicted taste worse in the centred space (mean AUC 0.80 → 0.75). Object type is part of many
   tastes. I shipped what the outcome metric said, not the proxy.
2. **The three-act flow I built first lost.** Moodboard → duels → swipes was my initial design.
   Per second of attention, moodboards were the most efficient interaction and duels the least; a
   duel costs more than a swipe and usually compares two pieces the person does not care for.
   Adding a duel stage made sessions worse (0.30 vs 0.33 without it).
3. **That ranking depends on an assumption, so I stress-tested it.** With moodboards at 1.3 s per
   tile and a quarter of tiles overlooked, moodboards tie with swipes (0.33 vs 0.34) instead of
   beating them; duels lose either way (0.25). Hence the shipped hybrid: boards first, then swipes,
   whose efficiency does not depend on the cost assumption. Every event is logged with its real
   duration so measured costs can replace assumed ones.
4. **Non-linearity matters more than anything else in the model.** With the same 100 labels, an RBF
   kernel reaches mean AUC 0.80 and a linear kernel 0.67. Lengthscale, noise levels and the number
   of PCA dimensions barely moved results; fewer than 256 random features did hurt.
5. **The textbook likelihood was not better.** Logistic regression with a Laplace approximation is
   the correct model for binary reactions. I implemented it (each Newton step is the same Gaussian
   solve with pseudo-targets, so everything downstream is shared) and it did not beat the closed
   form (0.29 vs 0.34).
6. **Random moodboards rank the catalog as well as adaptive ones** (AUC 0.70 vs 0.69). The gain
   from boards is throughput. Adaptive composition matters for the top of the ranking and for how
   often a board contains something you like (29% of tiles vs 20%), which is what keeps people going.
7. **Facet count is a reading aid, not an estimator.** Single-taste designers still average 1.6
   facets after a minute. Clustering in the category-centred space narrowed the gap only slightly.

### Rejected, and why

| Approach | Why not |
|---|---|
| Rocchio / single taste vector | Cannot represent two unrelated tastes; lowest list diversity; loses at every noise level |
| Bayesian linear model, LinTS / LinUCB | Same single-direction limit; far behind the kernel model with equal data |
| Logistic-Laplace GP | No accuracy gain, iterative solve |
| Duels in the default flow | Least information per second in every scenario |
| Greedy selection | Most likes per card (37%), worst ranking (AUC 0.57) — it never finds a second taste |
| UCB, BALD | Within noise of Thompson sampling on accuracy, 2–3× the compute, one more constant to tune |
| Category-centred or "content-removed" embeddings | Worse outcomes despite better proxy scores |
| DINOv2, CLIP ViT-B/32 | Behind SigLIP 2 on every encoder-independent test |
| Vector database at this scale | 3,382 × 64 floats is 0.9 MB; brute force is 12–40 ms |
| Fine-tuning an embedding | No preference data yet; frozen embeddings plus a per-user model need none |

## Latency

Engine time on a 2019 laptop CPU (i5-10210U, single thread, brute-force scoring of every item):

| Catalog | Events in log | Next question p50 | Recommendations p50 | Profile p50 |
|---|---|---|---|---|
| 3,382 | 7 | 24 ms | 12 ms | 15 ms |
| 3,382 | 47 | 36 ms | 16 ms | 18 ms |
| 3,382 | 107 | 64 ms | 21 ms | 24 ms |
| 33,820 | 47 | 104 ms | 117 ms | — |
| 101,460 | 47 | 245 ms | 351 ms | — |

Image embedding is offline: SigLIP 2 base runs at about 1.6 images/s on this CPU, which is the only
reason anything in this project was slow to build. Nothing in the request path touches a model.

## Taking it to production

**Real-time vs. asynchronous.** Embedding, PCA, map layout and descriptor scoring are batch jobs
triggered when a piece is added (seconds per image on a GPU worker, queued). The posterior, the next
question, the profile and ranking are real-time and cheap. A user's profile is their event log plus
two cached artefacts: the posterior weight vector and the facet medoids.

**Storage.** Events in Postgres, append-only (`user_id, project_id, seq, type, payload, ms`). Item
vectors in the same database with pgvector (`halfvec(64)`, HNSW) while the catalog is in the low
millions; this keeps dimension, material, location and availability filters in ordinary SQL next to
the vector operator. If filtered recall becomes the bottleneck, Qdrant's filterable HNSW and its
recommend API (positive and negative example vectors) map directly onto facet medoids and passed
pieces.

**Retrieval at scale.** A non-linear utility cannot be one nearest-neighbour query, so: one ANN query
per facet medoid, plus one per Thompson draw for exploration, union to a few thousand candidates,
then score with the exact model and re-rank. The engine already scores Thompson draws on a candidate
slice for this reason.

**Into search.** Taste is a re-ranking signal on top of whatever the designer filtered by. `/api/recs`
takes filters and returns scores with attributions; the Explore page shows the same query with
personalisation on and off.

**Monitoring.** Per session: predict-then-observe accuracy, interactions and seconds to a stable
top-30, like rate per board. Per cohort: whether saved or enquired-about pieces ranked higher under
the profile than without it. The `/api/log` sink already receives every interaction with its duration.

## Limits

- **Simulated designers are not designers.** The experiments rank approaches under stated
  assumptions. Whether a person feels understood has to be measured on people; predict-then-observe
  accuracy on real sessions is the first number I would watch.
- **The catalog is a stand-in.** Open museum collections and a retail dataset are two visual worlds
  that barely touch in embedding space, and 20th-century design is thin because it is not in the
  public domain. A gallery catalog is denser exactly where this one is sparse.
- **Every session starts from zero.** There is no population prior.
- **Profiles after 60 s are useful, not finished.** P@20 of 0.38 against a base rate around 0.10
  means roughly eight of the top twenty are right. It keeps improving with use, including from
  likes and passes while browsing.

## With more time

1. **A population prior.** Empirical-Bayes mean and covariance over the weights, learned from all
   sessions. The literature on small-data elicitation points to informative priors, not better
   acquisition rules, as the largest remaining win.
2. **Measured interaction costs** in place of assumed ones, then re-derive the default flow.
3. **Implicit signals:** dwell time, detail opens, saves to a project, as low-weight observations.
4. **Per-project profiles** sharing a per-designer prior — a designer's taste and a client's brief
   are different things.
5. **A stronger encoder** (SigLIP 2 so400m, or DINOv3 subject to its licence) evaluated with the
   same harness, and a small human-labelled set of style-similarity triplets to validate the space.
6. **A one-line written brief as a prior**, using the text tower that already scores descriptors.

## Run it

```bash
npm install
npm run dev            # http://localhost:3000 — the index in data/index is committed
npm test               # engine unit tests (posterior, sampling, replay, selection, clustering)
npm run sim -- model   # any experiment: representation | model | acquisition | duels | interaction
                       #   grids | pessimistic | diversity | noise | tune | latency
npx tsx sim/replay.ts "velvet"   # drive the HTTP API as a simulated designer
```

Rebuilding the data from scratch (Python 3.12, CPU is enough, about 1.5 hours for embeddings):

```bash
python -m venv .venv && .venv/Scripts/pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/Scripts/pip install -r pipeline/requirements.txt
python pipeline/ingest/met.py && python pipeline/ingest/aic.py && python pipeline/ingest/cma.py && python pipeline/ingest/abo.py
python pipeline/ingest/build_catalog.py && python pipeline/embed.py --model all && python pipeline/curate.py
python pipeline/build_index.py spaces && python pipeline/build_index.py eval
python pipeline/build_index.py personas && python pipeline/build_index.py export
```

## Repository map

| Path | What |
|---|---|
| `src/engine/` | The taste engine: `model.ts` (posterior, sampling, replay), `select.ts` (acquisition rules, MMR, DPP), `modes.ts` (facets), `session.ts` (policy, profile, recommendations) |
| `src/app/api/` | Thin stateless routes over the engine: `next`, `profile`, `recs`, `catalog`, `log` |
| `src/app/`, `src/components/` | The product: Discover, Profile, Explore, Lab |
| `sim/` | Experiment harness and simulated designers; writes `data/lab/*.json` |
| `pipeline/` | Ingestion, embedding, curation, index build, representation and ceiling studies |
| `data/index/` | What the server loads (2.8 MB) |
| `data/sim/`, `data/lab/` | Experiment inputs and results |

## Data and credits

3,382 pieces: The Metropolitan Museum of Art Open Access (CC0), Art Institute of Chicago (CC0),
The Cleveland Museum of Art Open Access (CC0), and Amazon Berkeley Objects (CC BY 4.0, Collins et
al., CVPR 2022). Each piece links to its source page in the app. Models: SigLIP 2 (Apache-2.0),
DINOv2 (Apache-2.0), OpenAI CLIP (MIT).

Key references: Pal et al., *PinnerSage* (KDD 2020); Wilson et al., *Efficiently Sampling Functions
from Gaussian Process Posteriors* (ICML 2020); Rahimi & Recht, *Random Features for Large-Scale Kernel
Machines* (2007); González et al., *Preferential Bayesian Optimization* (2017); Chu & Ghahramani,
*Preference Learning with Gaussian Processes* (2005); Houlsby et al., *BALD* (2011); Chen et al.,
*Fast Greedy MAP Inference for DPP* (NeurIPS 2018); Carbonell & Goldstein, *MMR* (1998); Tschannen et
al., *SigLIP 2* (2025); Balog & Zhai, *User Simulation for Evaluating Information Access Systems* (2023).
