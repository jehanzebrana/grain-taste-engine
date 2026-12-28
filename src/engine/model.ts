/**
 * The taste model.
 *
 * A designer's taste is a latent utility function f over pieces. We put a
 * Gaussian-process prior on f, expressed in weight space: f(x) = φ(x)·w with
 * w ~ N(0, I), where φ is either the embedding itself (linear kernel), random
 * Fourier features (RBF kernel — lets the model hold several unrelated tastes
 * at once), or a blend of the two.
 *
 * Every interaction becomes a noisy linear observation of w:
 *   like / pass           φ(x)·w        ≈ ±1
 *   duel  a ≻ b           (φ(a)−φ(b))·w ≈ +1      (a feature *difference*)
 *   moodboard picked      φ(x)·w        ≈ +1
 *   moodboard not picked  φ(x)·w        ≈ −small, very noisy ("not chosen" ≠ "disliked")
 *
 * so one closed-form posterior handles all three interaction types, and the
 * whole thing is solved in the dual: an n×n Cholesky where n = number of
 * observations (≤ a few hundred), independent of catalog size.
 */
import { cholesky, cholSolve, solveLower, RNG } from "./linalg";
import type { TasteEvent } from "../lib/types";

export interface FeatureSpec {
  kind: "linear" | "rff" | "hybrid";
  /** Number of random Fourier features (even). Ignored for "linear". */
  m: number;
  /** RBF length-scale on unit-norm embeddings. */
  lengthscale: number;
  /** Hybrid only: share of prior variance given to the linear kernel. */
  linearShare: number;
  seed: number;
}

/** Embeddings plus their feature map, both row-major. */
export interface Space {
  n: number;
  d: number;
  /** n×d unit-norm embeddings (the taste space). */
  x: Float32Array;
  m: number;
  /** n×m features; rows have unit norm, so prior variance of f is 1 everywhere. */
  phi: Float32Array;
  spec: FeatureSpec;
}

export function buildSpace(x: Float32Array, n: number, d: number, spec: FeatureSpec): Space {
  if (spec.kind === "linear") return { n, d, x, m: d, phi: x, spec };
  const half = spec.m >> 1;
  const rng = new RNG(spec.seed);
  const W = new Float32Array(half * d);
  for (let i = 0; i < W.length; i++) W[i] = rng.normal() / spec.lengthscale;
  const lin = spec.kind === "hybrid" ? spec.linearShare : 0;
  const off = lin > 0 ? d : 0;
  const m = off + 2 * half;
  const phi = new Float32Array(n * m);
  const sLin = Math.sqrt(lin);
  const sRff = Math.sqrt((1 - lin) / half);
  for (let i = 0; i < n; i++) {
    const xi = i * d;
    const pi = i * m;
    for (let k = 0; k < off; k++) phi[pi + k] = sLin * x[xi + k];
    for (let j = 0; j < half; j++) {
      let z = 0;
      const wj = j * d;
      for (let k = 0; k < d; k++) z += W[wj + k] * x[xi + k];
      phi[pi + off + 2 * j] = sRff * Math.cos(z);
      phi[pi + off + 2 * j + 1] = sRff * Math.sin(z);
    }
  }
  return { n, d, x, m, phi, spec };
}

export interface Hyper {
  likelihood: "gaussian" | "logistic";
  noiseSwipe: number;
  noiseDuel: number;
  noisePick: number;
  noiseUnpicked: number;
  /** Target for a moodboard tile that was shown but not picked (negative, small). */
  unpickedTarget: number;
  loveTarget: number;
  duelTarget: number;
  /** Logistic only: slope of the link. */
  logitScale: number;
}

export const DEFAULT_HYPER: Hyper = {
  likelihood: "gaussian",
  noiseSwipe: 0.35,
  noiseDuel: 0.6,
  noisePick: 0.45,
  noiseUnpicked: 2.5,
  unpickedTarget: -0.3,
  loveTarget: 1.6,
  duelTarget: 1,
  logitScale: 2,
};

export interface Obs {
  /** Index of the originating event in the log. */
  ev: number;
  /** Item whose feature enters positively. */
  a: number;
  /** Item subtracted (duels), or -1. */
  b: number;
  y: number;
  r: number;
  /** True when this observation is evidence *for* item `a` (like, pick, duel win). */
  positive: boolean;
  /** Counts toward predict-then-observe accuracy (explicit swipes and duels). */
  scored: boolean;
}

export function buildObs(events: TasteEvent[], h: Hyper): Obs[] {
  const out: Obs[] = [];
  events.forEach((e, ev) => {
    if (e.t === "swipe") {
      const y = e.v === 2 ? h.loveTarget : e.v;
      out.push({ ev, a: e.item, b: -1, y, r: h.noiseSwipe, positive: e.v > 0, scored: true });
    } else if (e.t === "duel") {
      out.push({ ev, a: e.win, b: e.lose, y: h.duelTarget, r: h.noiseDuel, positive: true, scored: true });
    } else if (e.t === "grid") {
      const picked = new Set(e.picked);
      for (const it of e.shown) {
        if (picked.has(it)) out.push({ ev, a: it, b: -1, y: 1, r: h.noisePick, positive: true, scored: false });
        else out.push({ ev, a: it, b: -1, y: h.unpickedTarget, r: h.noiseUnpicked, positive: false, scored: false });
      }
    }
  });
  return out;
}

/** Every item the user has already been shown. */
export function seenItems(events: TasteEvent[]): Set<number> {
  const s = new Set<number>();
  for (const e of events) {
    if (e.t === "swipe") s.add(e.item);
    else if (e.t === "duel") s.add(e.win).add(e.lose);
    else if (e.t === "duel_skip") s.add(e.a).add(e.b);
    else for (const i of e.shown) s.add(i);
  }
  return s;
}

export interface Posterior {
  space: Space;
  obs: Obs[];
  n: number;
  /** n×m observation rows. */
  A: Float32Array;
  /** Effective targets (minus prior mean) and noise per observation. */
  y: Float64Array;
  r: Float64Array;
  /** Gram matrix A Aᵀ, n×n (kept so replays and prefix posteriors cost no further kernel work). */
  K: Float64Array;
  /** Lower Cholesky of A Aᵀ + diag(r), n×n. */
  L: Float64Array;
  /** Dual weights: posterior mean f(x) = Σ_i alpha_i · (A_i · φ(x)). */
  alpha: Float64Array;
  /** Posterior mean of w (m). */
  w: Float32Array;
  /** Optional prior mean per item (from "steer" edits). */
  prior: Float32Array | null;
}

function obsRows(space: Space, obs: Obs[]): Float32Array {
  const { m, phi } = space;
  const A = new Float32Array(obs.length * m);
  obs.forEach((o, i) => {
    const row = i * m;
    const pa = o.a * m;
    if (o.b < 0) for (let k = 0; k < m; k++) A[row + k] = phi[pa + k];
    else {
      const pb = o.b * m;
      for (let k = 0; k < m; k++) A[row + k] = phi[pa + k] - phi[pb + k];
    }
  });
  return A;
}

function gram(A: Float32Array, n: number, m: number): Float64Array {
  const G = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const ri = i * m;
    for (let j = 0; j <= i; j++) {
      const rj = j * m;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      let k = 0;
      for (const end = m - 3; k < end; k += 4) {
        s0 += A[ri + k] * A[rj + k];
        s1 += A[ri + k + 1] * A[rj + k + 1];
        s2 += A[ri + k + 2] * A[rj + k + 2];
        s3 += A[ri + k + 3] * A[rj + k + 3];
      }
      for (; k < m; k++) s0 += A[ri + k] * A[rj + k];
      const s = s0 + s1 + s2 + s3;
      G[i * n + j] = s;
      G[j * n + i] = s;
    }
  }
  return G;
}

function weightsFromDual(A: Float32Array, alpha: ArrayLike<number>, n: number, m: number): Float32Array {
  const w = new Float32Array(m);
  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    if (a === 0) continue;
    const row = i * m;
    for (let k = 0; k < m; k++) w[k] += a * A[row + k];
  }
  return w;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Fit the posterior. With the Gaussian likelihood this is one Cholesky.
 * With the logistic likelihood we run a few Newton steps of the Laplace
 * approximation; each step is *the same Gaussian solve* with pseudo-targets
 * and pseudo-noise, so everything downstream (sampling, variance, attribution)
 * is shared between the two.
 */
export function fit(space: Space, obs: Obs[], h: Hyper, prior: Float32Array | null = null): Posterior {
  const n = obs.length;
  const m = space.m;
  const A = obsRows(space, obs);
  const K = gram(A, n, m);
  const y0 = new Float64Array(n);
  const r = new Float64Array(n);
  obs.forEach((o, i) => {
    const p = prior ? prior[o.a] - (o.b >= 0 ? prior[o.b] : 0) : 0;
    y0[i] = o.y - p;
    r[i] = o.r;
  });
  let y: Float64Array = y0;
  let L: Float64Array = new Float64Array(0);
  let alpha: Float64Array = new Float64Array(n);

  const solve = () => {
    const G = Float64Array.from(K);
    for (let i = 0; i < n; i++) G[i * n + i] += r[i];
    L = cholesky(G, n);
    alpha = cholSolve(L, n, y);
  };

  if (h.likelihood === "gaussian" || n === 0) {
    solve();
  } else {
    // Labels in {−1,+1}; observation weight ∝ 1/noise so weak evidence stays weak.
    const c = h.logitScale;
    const lab = obs.map((o) => (o.y >= 0 ? 1 : -1));
    const wt = obs.map((o) => Math.min(1, h.noiseSwipe / o.r) * Math.min(2, Math.abs(o.y) < 1 ? 1 : Math.abs(o.y)));
    let f: Float64Array = new Float64Array(n);
    y = new Float64Array(n);
    for (let it = 0; it < 8; it++) {
      for (let i = 0; i < n; i++) {
        const s = sigmoid(c * lab[i] * f[i]);
        const g = wt[i] * c * lab[i] * (1 - s);
        const W = Math.max(wt[i] * c * c * s * (1 - s), 1e-4);
        r[i] = 1 / W;
        y[i] = f[i] + g / W;
      }
      solve();
      const fNew = new Float64Array(n);
      let delta = 0;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += K[i * n + j] * alpha[j];
        fNew[i] = s;
        delta = Math.max(delta, Math.abs(s - f[i]));
      }
      f = fNew;
      if (delta < 1e-3) break;
    }
  }
  return { space, obs, n, A, y, r, K, L, alpha, w: weightsFromDual(A, alpha, n, m), prior };
}

/** φ(i)·w, unrolled four-wide (this inner product is the engine's hot loop). */
function dotPhi(phi: Float32Array, row: number, w: Float32Array, m: number): number {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  let k = 0;
  for (const end = m - 3; k < end; k += 4) {
    s0 += phi[row + k] * w[k];
    s1 += phi[row + k + 1] * w[k + 1];
    s2 += phi[row + k + 2] * w[k + 2];
    s3 += phi[row + k + 3] * w[k + 3];
  }
  for (; k < m; k++) s0 += phi[row + k] * w[k];
  return s0 + s1 + s2 + s3;
}

/** f(x) for every catalog item under weight vector w (plus prior mean). */
export function scoreAll(space: Space, w: Float32Array, prior: Float32Array | null = null): Float32Array {
  const { n, m, phi } = space;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dotPhi(phi, i * m, w, m) + (prior ? prior[i] : 0);
  return out;
}

/** Same, but only for the listed items; every other entry is -Infinity so it can never be selected. */
export function scoreSome(space: Space, w: Float32Array, items: number[], prior: Float32Array | null = null): Float32Array {
  const { n, m, phi } = space;
  const out = new Float32Array(n).fill(-Infinity);
  for (const i of items) out[i] = dotPhi(phi, i * m, w, m) + (prior ? prior[i] : 0);
  return out;
}

/**
 * One exact posterior sample of w via Matheron's rule (pathwise conditioning):
 * draw from the prior, then correct by the residual it leaves on the data.
 * Cost is O(n² + nm) — no m×m covariance is ever formed.
 */
export function sampleWeights(post: Posterior, rng: RNG): Float32Array {
  const { n, A, L, y, r } = post;
  const m = post.space.m;
  const w0 = new Float32Array(m);
  for (let k = 0; k < m; k++) w0[k] = rng.normal();
  if (n === 0) return w0;
  const resid = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = i * m;
    for (let k = 0; k < m; k++) s += A[row + k] * w0[k];
    resid[i] = y[i] - s - Math.sqrt(r[i]) * rng.normal();
  }
  const beta = cholSolve(L, n, resid);
  for (let i = 0; i < n; i++) {
    const b = beta[i];
    const row = i * m;
    for (let k = 0; k < m; k++) w0[k] += b * A[row + k];
  }
  return w0;
}

/** v_i = L⁻¹ A φ(i); posterior cov(i,j) = φ(i)·φ(j) − v_i·v_j. */
export function whiten(post: Posterior, item: number): Float64Array {
  const { n, A, L } = post;
  const { m, phi } = post.space;
  const k = new Float64Array(n);
  const pi = item * m;
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = i * m;
    for (let j = 0; j < m; j++) s += A[row + j] * phi[pi + j];
    k[i] = s;
  }
  return solveLower(L, n, k);
}

export function variance(post: Posterior, item: number, v = whiten(post, item)): number {
  let s = 1; // rows of φ have unit norm
  for (let i = 0; i < v.length; i++) s -= v[i] * v[i];
  return Math.max(s, 1e-9);
}

export function covariance(post: Posterior, i: number, j: number, vi: Float64Array, vj: Float64Array): number {
  const { m, phi } = post.space;
  let s = 0;
  for (let k = 0; k < m; k++) s += phi[i * m + k] * phi[j * m + k];
  for (let k = 0; k < vi.length; k++) s -= vi[k] * vj[k];
  return s;
}

/**
 * Predict-then-observe replay: for every explicit reaction, what did the model
 * expect just before it happened?
 *
 * No refitting is needed. Row k of the Cholesky factor is L_k⁻¹ k_k (the new
 * observation's kernel column, whitened by everything before it), and
 * z = L⁻¹y is shared by every prefix, so the prediction for observation k from
 * observations 0..k-1 is the dot product L[k, :k] · z[:k] — O(n) each.
 * (Exact for the Gaussian likelihood; for logistic it replays the final
 * pseudo-observations, a close approximation.)
 */
export function prequential(post: Posterior): { ev: number; correct: boolean; margin: number }[] {
  const { n, L, y, obs } = post;
  const z = solveLower(L, n, y);
  const out: { ev: number; correct: boolean; margin: number }[] = [];
  for (let k = 3; k < n; k++) {
    const o = obs[k];
    // Scored observations are swipes and duels: one observation per event, so "everything before k" is "every earlier event".
    if (!o.scored || obs[k - 1].ev === o.ev) continue;
    let pred = 0;
    for (let i = 0; i < k; i++) pred += L[k * n + i] * z[i];
    out.push({ ev: o.ev, correct: pred * o.y > 0, margin: pred });
  }
  return out;
}

/**
 * Posterior-mean weights as they stood after only the first `p` observations —
 * again free, from the leading block of the factorisation already computed.
 */
export function prefixWeights(post: Posterior, p: number): Float32Array {
  return weightsFromDual(post.A, cholSolve(post.L, post.n, post.y, p), p, post.space.m);
}
