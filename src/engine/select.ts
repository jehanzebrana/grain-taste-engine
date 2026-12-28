/**
 * Deciding what to show next.
 *
 * Several interchangeable acquisition rules per interaction type, so the
 * experiment harness can compare them on equal footing. The shipped policy
 * (policy.ts) picks among them based on what the experiments showed.
 */
import { RNG, normCdf, normPdf } from "./linalg";
import { Posterior, Space, covariance, sampleWeights, scoreSome, variance, whiten } from "./model";

export type SwipeRule = "random" | "greedy" | "ts" | "ucb" | "bald" | "coverage-then-greedy";
export type DuelRule = "random" | "dts" | "eubo" | "bald" | "champion";
export type GridRule = "random" | "coverage" | "ts-batch" | "dpp" | "mixed";

/** Cosine similarity in the taste space. */
export function cos(space: Space, i: number, j: number): number {
  const { d, x } = space;
  let s = 0;
  for (let k = 0; k < d; k++) s += x[i * d + k] * x[j * d + k];
  return s;
}

/** Indices of the k largest scores among `cands`. */
export function topK(scores: ArrayLike<number>, cands: number[], k: number): number[] {
  if (cands.length <= k) return [...cands].sort((a, b) => scores[b] - scores[a]);
  // Partial selection: keep a small sorted buffer (k is tiny relative to the catalog).
  const buf: number[] = [];
  for (const c of cands) {
    if (buf.length < k) {
      buf.push(c);
      if (buf.length === k) buf.sort((a, b) => scores[b] - scores[a]);
    } else if (scores[c] > scores[buf[k - 1]]) {
      let p = k - 1;
      while (p > 0 && scores[buf[p - 1]] < scores[c]) {
        buf[p] = buf[p - 1];
        p--;
      }
      buf[p] = c;
    }
  }
  if (buf.length < k) buf.sort((a, b) => scores[b] - scores[a]);
  return buf;
}

/** Farthest-point traversal: k items spread as widely as possible over the taste space. */
export function farthestFirst(space: Space, cands: number[], k: number, rng: RNG, anchors: number[] = []): number[] {
  const out: number[] = [];
  const minSim = new Float32Array(cands.length).fill(-2);
  const absorb = (item: number) => {
    for (let c = 0; c < cands.length; c++) {
      const s = cos(space, cands[c], item);
      if (s > minSim[c]) minSim[c] = s;
    }
  };
  for (const a of anchors) absorb(a);
  if (anchors.length === 0 && cands.length) {
    const first = cands[rng.int(cands.length)];
    out.push(first);
    absorb(first);
  }
  while (out.length < k && out.length < cands.length) {
    let best = -1;
    let bestSim = Infinity;
    for (let c = 0; c < cands.length; c++) {
      if (minSim[c] < bestSim && !out.includes(cands[c])) {
        bestSim = minSim[c];
        best = c;
      }
    }
    if (best < 0) break;
    out.push(cands[best]);
    absorb(cands[best]);
  }
  return out;
}

/** Maximal marginal relevance: trade score against similarity to what is already chosen. */
export function mmr(space: Space, scores: ArrayLike<number>, cands: number[], k: number, lambda: number): number[] {
  if (lambda <= 0) return topK(scores, cands, k);
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of cands) {
    if (scores[c] < lo) lo = scores[c];
    if (scores[c] > hi) hi = scores[c];
  }
  const span = hi - lo || 1;
  const out: number[] = [];
  const maxSim = new Float32Array(cands.length).fill(0);
  const taken = new Uint8Array(cands.length);
  while (out.length < k && out.length < cands.length) {
    let best = -1;
    let bestV = -Infinity;
    for (let c = 0; c < cands.length; c++) {
      if (taken[c]) continue;
      const v = (1 - lambda) * ((scores[cands[c]] - lo) / span) - lambda * maxSim[c];
      if (v > bestV) {
        bestV = v;
        best = c;
      }
    }
    taken[best] = 1;
    out.push(cands[best]);
    for (let c = 0; c < cands.length; c++) {
      if (taken[c]) continue;
      const s = cos(space, cands[c], cands[best]);
      if (s > maxSim[c]) maxSim[c] = s;
    }
  }
  return out;
}

/**
 * Greedy MAP for a determinantal point process (Chen, Zhang & Zhou, NeurIPS 2018)
 * with kernel L_ij = q_i · S_ij · q_j, S = RBF similarity in the taste space and
 * q = exp(theta · normalised score). O(k² · |cands|).
 */
export function dppGreedy(space: Space, scores: ArrayLike<number>, cands: number[], k: number, theta: number): number[] {
  const n = cands.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of cands) {
    if (scores[c] < lo) lo = scores[c];
    if (scores[c] > hi) hi = scores[c];
  }
  const span = hi - lo || 1;
  const q = new Float64Array(n);
  const d2 = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    q[c] = Math.exp(theta * ((scores[cands[c]] - lo) / span));
    d2[c] = q[c] * q[c];
  }
  const sim = (a: number, b: number) => Math.exp(2 * (cos(space, cands[a], cands[b]) - 1));
  const C: Float64Array[] = Array.from({ length: n }, () => new Float64Array(k));
  const out: number[] = [];
  const taken = new Uint8Array(n);
  for (let t = 0; t < k && t < n; t++) {
    let j = -1;
    let best = 1e-12;
    for (let c = 0; c < n; c++) {
      if (!taken[c] && d2[c] > best) {
        best = d2[c];
        j = c;
      }
    }
    if (j < 0) break;
    taken[j] = 1;
    out.push(cands[j]);
    const dj = Math.sqrt(d2[j]);
    for (let c = 0; c < n; c++) {
      if (taken[c]) continue;
      let e = q[c] * sim(c, j) * q[j];
      for (let s = 0; s < t; s++) e -= C[j][s] * C[c][s];
      e /= dj;
      C[c][t] = e;
      d2[c] -= e * e;
    }
  }
  return out;
}

export interface Ctx {
  space: Space;
  post: Posterior;
  /** Posterior mean score per item. */
  mean: Float32Array;
  /** Items eligible to be shown. */
  cands: number[];
  rng: RNG;
}

const std = (ctx: Ctx, i: number) => Math.sqrt(variance(ctx.post, i));

/**
 * One Thompson draw: a plausible version of the user's taste, scored over a random
 * slice of the candidates. Sub-sampling keeps a draw at a fixed cost regardless of
 * catalog size (at scale the slice would come from an ANN query instead) and adds
 * variety between consecutive draws.
 */
const DRAW_POOL = 1200;
function draw(ctx: Ctx): { scores: Float32Array; pool: number[] } {
  const { cands, rng } = ctx;
  let pool = cands;
  if (cands.length > DRAW_POOL) {
    const start = rng.int(cands.length);
    const step = Math.max(1, Math.floor(cands.length / DRAW_POOL));
    pool = [];
    for (let t = 0; t < DRAW_POOL; t++) pool.push(cands[(start + t * step) % cands.length]);
  }
  return { scores: scoreSome(ctx.space, sampleWeights(ctx.post, rng), pool, ctx.post.prior), pool };
}

/** A manageable pool to run pairwise / variance computations on: optimistic top slice plus random probes. */
function shortlist(ctx: Ctx, size: number): number[] {
  const { cands, mean, rng } = ctx;
  const pool = new Set(topK(mean, cands, size));
  const d = draw(ctx);
  for (const i of topK(d.scores, d.pool, size)) pool.add(i);
  for (let t = 0; t < size && pool.size < cands.length; t++) pool.add(cands[rng.int(cands.length)]);
  return [...pool];
}

/** Mutual information between a binary outcome and f when f ~ N(mu, s²) under a probit link (Houlsby et al. 2011). */
function bald(mu: number, s2: number): number {
  const p = normCdf(mu / Math.sqrt(s2 + 1));
  const H = p <= 0 || p >= 1 ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  const C = Math.sqrt((Math.PI * Math.LN2) / 2);
  return H - (C / Math.sqrt(s2 + C * C)) * Math.exp((-mu * mu) / (2 * (s2 + C * C)));
}

export function pickSwipe(ctx: Ctx, rule: SwipeRule, k: number, judged = ctx.post.n): number[] {
  const { cands, mean, rng, space, post } = ctx;
  if (cands.length <= k) return [...cands];
  switch (rule) {
    case "random":
      return rng.shuffle([...cands]).slice(0, k);
    case "greedy":
      return topK(mean, cands, k);
    case "coverage-then-greedy":
      // Scheduled exploration: uniform coverage first, then pure exploitation.
      return judged < 12 ? farthestFirst(space, rng.shuffle([...cands]).slice(0, 400), k, rng) : topK(mean, cands, k);
    case "ts": {
      // One fresh posterior draw per slot; each slot takes that draw's favourite.
      const out: number[] = [];
      for (let t = 0; t < k; t++) {
        const d = draw(ctx);
        const best = topK(d.scores, d.pool, k + 2).find((i) => !out.includes(i) && out.every((o) => cos(space, i, o) < 0.9));
        if (best !== undefined) out.push(best);
      }
      return out.length ? out : topK(mean, cands, k);
    }
    case "ucb": {
      const pool = shortlist(ctx, 120);
      const u = new Map(pool.map((i) => [i, mean[i] + 1.0 * std(ctx, i)]));
      return pool.sort((a, b) => u.get(b)! - u.get(a)!).slice(0, k);
    }
    case "bald": {
      const pool = shortlist(ctx, 120);
      const u = new Map(pool.map((i) => [i, bald(mean[i], variance(post, i))]));
      return pool.sort((a, b) => u.get(b)! - u.get(a)!).slice(0, k);
    }
  }
}

export function pickDuel(ctx: Ctx, rule: DuelRule): [number, number] {
  const { cands, mean, rng, space, post } = ctx;
  const distinct = (a: number, b: number) => a !== b && cos(space, a, b) < 0.92;
  const fallback = (): [number, number] => {
    const a = cands[rng.int(cands.length)];
    let b = a;
    for (let t = 0; t < 50 && !distinct(a, b); t++) b = cands[rng.int(cands.length)];
    return [a, b];
  };
  if (rule === "random" || cands.length < 4) return fallback();

  if (rule === "dts") {
    // Double Thompson sampling: two independent posterior draws each nominate their favourite.
    const first = draw(ctx);
    const a = topK(first.scores, first.pool, 1)[0];
    for (let t = 0; t < 6; t++) {
      const d = draw(ctx);
      const b = topK(d.scores, d.pool, 8).find((i) => distinct(a, i));
      if (b !== undefined) return [a, b];
    }
    return fallback();
  }

  const pool = shortlist(ctx, 28);
  const v = new Map(pool.map((i) => [i, whiten(post, i)]));
  const diffVar = (a: number, b: number) =>
    Math.max(variance(post, a, v.get(a)!) + variance(post, b, v.get(b)!) - 2 * covariance(post, a, b, v.get(a)!, v.get(b)!), 1e-9);

  if (rule === "champion") {
    // Current best guess vs. the challenger we are least sure it beats.
    const a = topK(mean, pool, 1)[0];
    let best = -1;
    let bestV = -Infinity;
    for (const b of pool) {
      if (!distinct(a, b)) continue;
      const s2 = diffVar(a, b);
      const val = Math.sqrt(s2) * normPdf((mean[a] - mean[b]) / Math.sqrt(s2));
      if (val > bestV) {
        bestV = val;
        best = b;
      }
    }
    return best < 0 ? fallback() : [a, best];
  }

  let bestPair: [number, number] | null = null;
  let bestV = -Infinity;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i];
      const b = pool[j];
      if (!distinct(a, b)) continue;
      const s2 = diffVar(a, b);
      const delta = mean[a] - mean[b];
      let val: number;
      if (rule === "eubo") {
        // Expected utility of the best option: E[max(f_a, f_b)].
        const s = Math.sqrt(s2);
        val = mean[b] + delta * normCdf(delta / s) + s * normPdf(delta / s);
      } else {
        val = bald(delta, s2);
      }
      if (val > bestV) {
        bestV = val;
        bestPair = [a, b];
      }
    }
  }
  return bestPair ?? fallback();
}

export function pickGrid(ctx: Ctx, rule: GridRule, k: number): number[] {
  const { cands, mean, rng, space, post } = ctx;
  if (cands.length <= k) return [...cands];
  switch (rule) {
    case "random":
      return rng.shuffle([...cands]).slice(0, k);
    case "coverage":
      return farthestFirst(space, rng.shuffle([...cands]).slice(0, 600), k, rng);
    case "ts-batch": {
      // Parallel Thompson sampling: every tile is a different plausible version of the user's taste.
      const out: number[] = [];
      for (let t = 0; t < k * 2 && out.length < k; t++) {
        const d = draw(ctx);
        const pick = topK(d.scores, d.pool, k + 4).find((i) => !out.includes(i) && out.every((o) => cos(space, i, o) < 0.8));
        if (pick !== undefined) out.push(pick);
      }
      for (const i of topK(mean, cands, k * 2)) if (out.length < k && !out.includes(i)) out.push(i);
      return out;
    }
    case "mixed": {
      // Half the board exploits (optimistic, DPP-spread), half explores (independent Thompson draws).
      const half = pickGrid(ctx, "dpp", Math.ceil(k / 2));
      const rest = pickGrid({ ...ctx, cands: cands.filter((i) => !half.includes(i)) }, "ts-batch", k - half.length);
      return rng.shuffle([...half, ...rest]);
    }
    case "dpp": {
      // Quality = optimistic score, diversity = DPP repulsion.
      const pool = shortlist(ctx, 150);
      const u = new Float32Array(space.n);
      for (const i of pool) u[i] = mean[i] + std(ctx, i);
      return dppGreedy(space, u, pool, k, 1.5);
    }
  }
}
