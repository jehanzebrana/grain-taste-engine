import { test } from "node:test";
import assert from "node:assert/strict";
import { RNG, cholesky, cholSolve } from "./linalg";
import { DEFAULT_HYPER, buildObs, buildSpace, fit, prequential, sampleWeights, scoreAll, variance, covariance, whiten } from "./model";
import { dppGreedy, farthestFirst, mmr, topK } from "./select";
import { agglomerate, DEFAULT_MODE_OPTS } from "./modes";
import type { TasteEvent } from "../lib/types";

function randomUnit(n: number, d: number, seed: number): Float32Array {
  const rng = new RNG(seed);
  const x = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < d; k++) { x[i * d + k] = rng.normal(); s += x[i * d + k] ** 2; }
    for (let k = 0; k < d; k++) x[i * d + k] /= Math.sqrt(s);
  }
  return x;
}

const n = 300, d = 12;
const x = randomUnit(n, d, 7);
const space = buildSpace(x, n, d, { kind: "hybrid", m: 64, lengthscale: 0.8, linearShare: 0.3, seed: 3 });
const events: TasteEvent[] = [
  { t: "grid", shown: [0, 1, 2, 3, 4, 5], picked: [1, 4] },
  { t: "duel", win: 10, lose: 11 },
  { t: "swipe", item: 20, v: 1 },
  { t: "swipe", item: 21, v: -1 },
  { t: "duel", win: 30, lose: 20 },
  { t: "swipe", item: 22, v: 2 },
  { t: "swipe", item: 23, v: -1 },
];

test("feature rows have unit norm and approximate the kernel", () => {
  for (const i of [0, 17, 299]) {
    let s = 0;
    for (let k = 0; k < space.m; k++) s += space.phi[i * space.m + k] ** 2;
    assert.ok(Math.abs(s - 1) < 1e-5);
  }
  const big = buildSpace(x, n, d, { kind: "rff", m: 4096, lengthscale: 0.8, linearShare: 0, seed: 1 });
  let err = 0;
  for (let t = 0; t < 50; t++) {
    const i = t, j = 299 - t;
    let k = 0, d2 = 0;
    for (let q = 0; q < big.m; q++) k += big.phi[i * big.m + q] * big.phi[j * big.m + q];
    for (let q = 0; q < d; q++) d2 += (x[i * d + q] - x[j * d + q]) ** 2;
    err = Math.max(err, Math.abs(k - Math.exp(-d2 / (2 * 0.8 * 0.8))));
  }
  assert.ok(err < 0.06, `kernel approx err ${err}`);
});

test("dual posterior equals the primal (weight-space) solution", () => {
  const obs = buildObs(events, DEFAULT_HYPER);
  const post = fit(space, obs, DEFAULT_HYPER);
  const m = space.m;
  // Primal: (I + Aᵀ R⁻¹ A) w = Aᵀ R⁻¹ y
  const H = new Float64Array(m * m);
  const b = new Float64Array(m);
  for (let k = 0; k < m; k++) H[k * m + k] = 1;
  for (let i = 0; i < post.n; i++)
    for (let p = 0; p < m; p++) {
      b[p] += (post.A[i * m + p] * post.y[i]) / post.r[i];
      for (let q = 0; q < m; q++) H[p * m + q] += (post.A[i * m + p] * post.A[i * m + q]) / post.r[i];
    }
  const Hc = Float64Array.from(H);
  const w = cholSolve(cholesky(Hc, m), m, b);
  for (let k = 0; k < m; k++) assert.ok(Math.abs(w[k] - post.w[k]) < 1e-4);
  // Variance: φᵀ H⁻¹ φ
  for (const it of [5, 20, 200]) {
    const phi = space.phi.subarray(it * m, (it + 1) * m);
    const sol = cholSolve(Hc, m, phi);
    let v = 0;
    for (let k = 0; k < m; k++) v += phi[k] * sol[k];
    assert.ok(Math.abs(v - variance(post, it)) < 1e-4);
  }
});

test("Matheron samples have the posterior mean and covariance", () => {
  const post = fit(space, buildObs(events, DEFAULT_HYPER), DEFAULT_HYPER);
  const rng = new RNG(11);
  const S = 6000;
  const a = 20, b = 150;
  let sa = 0, sb = 0, saa = 0, sab = 0;
  for (let s = 0; s < S; s++) {
    const f = scoreAll(space, sampleWeights(post, rng));
    sa += f[a]; sb += f[b]; saa += f[a] * f[a]; sab += f[a] * f[b];
  }
  const mean = scoreAll(space, post.w);
  const ma = sa / S, mb = sb / S;
  assert.ok(Math.abs(ma - mean[a]) < 0.03);
  assert.ok(Math.abs(mb - mean[b]) < 0.05);
  assert.ok(Math.abs(saa / S - ma * ma - variance(post, a)) < 0.03);
  assert.ok(Math.abs(sab / S - ma * mb - covariance(post, a, b, whiten(post, a), whiten(post, b))) < 0.03);
});

test("prequential replay equals refitting on each prefix", () => {
  const post = fit(space, buildObs(events, DEFAULT_HYPER), DEFAULT_HYPER);
  const pq = prequential(post);
  assert.ok(pq.length >= 3);
  for (const p of pq) {
    const prefix = fit(space, buildObs(events.slice(0, p.ev), DEFAULT_HYPER), DEFAULT_HYPER);
    const f = scoreAll(space, prefix.w);
    const e = events[p.ev];
    const ref = e.t === "swipe" ? f[e.item] : e.t === "duel" ? f[e.win] - f[e.lose] : NaN;
    assert.ok(Math.abs(ref - p.margin) < 1e-4, `${ref} vs ${p.margin}`);
  }
});

test("logistic Laplace agrees in sign with the Gaussian fit and stays finite", () => {
  const h = { ...DEFAULT_HYPER, likelihood: "logistic" as const };
  const post = fit(space, buildObs(events, h), h);
  const f = scoreAll(space, post.w);
  assert.ok(f[20] > 0 && f[22] > 0 && f[21] < 0 && f[23] < 0);
  assert.ok(f.every(Number.isFinite));
});

test("selection helpers", () => {
  const all = Array.from({ length: n }, (_, i) => i);
  const scores = Float32Array.from(all, (i) => Math.sin(i));
  const top = topK(scores, all, 5);
  const ref = [...all].sort((a, b) => scores[b] - scores[a]).slice(0, 5);
  assert.deepEqual(top, ref);
  const rng = new RNG(1);
  assert.equal(new Set(farthestFirst(space, all, 10, rng)).size, 10);
  assert.equal(new Set(mmr(space, scores, all, 10, 0.5)).size, 10);
  assert.equal(new Set(dppGreedy(space, scores, all.slice(0, 100), 10, 1)).size, 10);
});

test("agglomeration separates two planted tastes", () => {
  const xs = new Float32Array(20 * 4);
  const rng = new RNG(5);
  for (let i = 0; i < 20; i++) {
    const c = i < 10 ? [1, 0, 0, 0] : [0, 1, 0, 0];
    let s = 0;
    for (let k = 0; k < 4; k++) { xs[i * 4 + k] = c[k] + 0.15 * rng.normal(); s += xs[i * 4 + k] ** 2; }
    for (let k = 0; k < 4; k++) xs[i * 4 + k] /= Math.sqrt(s);
  }
  const sp = buildSpace(xs, 20, 4, { kind: "linear", m: 0, lengthscale: 1, linearShare: 1, seed: 1 });
  const cl = agglomerate(sp, Array.from({ length: 20 }, (_, i) => i), DEFAULT_MODE_OPTS);
  assert.equal(cl.length, 2);
  assert.ok(cl.every((c) => c.every((i) => i < 10) || c.every((i) => i >= 10)));
});
