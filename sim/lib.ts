/**
 * Experiment harness: simulated designers interacting with the *shipped* policy code.
 *
 * Ground-truth utilities come from pipeline/build_index.py and are defined in
 * representations the engine does not use (hidden metadata, a different image
 * encoder, a different text encoder), so an arm cannot score well merely by
 * sharing geometry with the simulator.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AskKind, Item, TasteEvent } from "../src/lib/types";
import type { Index } from "../src/engine/index";
import { RNG } from "../src/engine/linalg";
import { FeatureSpec, buildSpace } from "../src/engine/model";
import { PolicyConfig, State, chooseAsk, computeState, ild, rankDiverse } from "../src/engine/session";
import { cos, topK } from "../src/engine/select";

const SIM = path.join(process.cwd(), "data", "sim");

export interface Persona {
  id: number;
  kind: "meta" | "dino" | "text";
  label: string;
  modes: number[][];
  liked: number;
  u: Float32Array;
}

export function loadPersonas(): Persona[] {
  const meta = JSON.parse(readFileSync(path.join(SIM, "personas.json"), "utf8")) as Omit<Persona, "u">[];
  const { n } = JSON.parse(readFileSync(path.join(SIM, "spaces.json"), "utf8"));
  const buf = readFileSync(path.join(SIM, "util.f32"));
  const all = new Float32Array(buf.buffer, buf.byteOffset, meta.length * n);
  return meta.map((p, i) => ({ ...p, u: all.subarray(i * n, (i + 1) * n) }));
}

const spaceCache = new Map<string, Index>();
export function loadIndex(space: string, features: FeatureSpec, facetSpace?: string): Index {
  const key = space + JSON.stringify(features) + (facetSpace ?? "");
  let idx = spaceCache.get(key);
  if (!idx) {
    const { n, d } = JSON.parse(readFileSync(path.join(SIM, "spaces.json"), "utf8"));
    const buf = readFileSync(path.join(SIM, `space_${space}.f32`));
    const x = new Float32Array(buf.buffer, buf.byteOffset, n * d).slice();
    const items = Array.from({ length: n }, (_, i) => ({ i }) as Item);
    idx = { items, space: buildSpace(x, n, d, features), vocab: { terms: [], z: new Int8Array(0) } };
    if (facetSpace) {
      const fb = readFileSync(path.join(SIM, `space_${facetSpace}.f32`));
      idx.facetX = new Float32Array(fb.buffer, fb.byteOffset, n * d).slice();
    }
    spaceCache.set(key, idx);
  }
  return idx;
}

export interface Arm {
  name: string;
  space: string;
  features: FeatureSpec;
  policy: PolicyConfig;
  /** Force one interaction type, or let the staged policy decide. */
  mode: "auto" | AskKind;
  /** Group facets in a different embedding than the one taste is scored in. */
  facetSpace?: string;
  /** Classic relevance-feedback baseline instead of the Bayesian model. */
  rocchio?: boolean;
}

/** Assumed seconds of designer attention per interaction (stated assumption, not a measurement). */
export const COST = { perTile: 0.8, grid: (k: number) => 2 + COST.perTile * k, duel: 3.5, swipe: 2 };
/** Probability that a simulated designer actually looks at a given moodboard tile (1 = reads every tile). */
export const GRID = { attention: 1 };
export const CHECKPOINTS = [15, 30, 45, 60, 90, 120];

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

function rocchioScores(index: Index, events: TasteEvent[]): Float32Array {
  const { n, d, x } = index.space;
  const q = new Float32Array(d);
  const add = (i: number, w: number) => {
    for (let k = 0; k < d; k++) q[k] += w * x[i * d + k];
  };
  let pos = 0, neg = 0;
  const P: [number, number][] = [], N: [number, number][] = [];
  for (const e of events) {
    if (e.t === "swipe") (e.v > 0 ? P : N).push([e.item, 1]);
    else if (e.t === "duel") { P.push([e.win, 0.5]); N.push([e.lose, 0.5]); }
    else if (e.t === "grid") for (const i of e.shown) (e.picked.includes(i) ? P : N).push([i, e.picked.includes(i) ? 1 : 0.15]);
  }
  for (const [, w] of P) pos += w;
  for (const [, w] of N) neg += w;
  for (const [i, w] of P) add(i, w / (pos || 1));
  for (const [i, w] of N) add(i, (-0.5 * w) / (neg || 1));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < d; k++) s += q[k] * x[i * d + k];
    out[i] = s;
  }
  return out;
}

export interface Metrics {
  p20: number;
  ndcg20: number;
  auc: number;
  /** Share of the persona's taste modes represented (≥2 pieces) in the diversified top-20. */
  modeRecall: number;
  ild20: number;
  /** Precision of the diversified list actually shown to users. */
  p20div: number;
  modesFound: number;
}

export function evaluate(st: State, p: Persona): Metrics {
  const { index } = st;
  const unseen: number[] = [];
  for (let i = 0; i < index.items.length; i++) if (!st.seen.has(i)) unseen.push(i);
  const top = topK(st.mean, unseen, 20);
  const rel = (i: number) => (p.u[i] > 0 ? 1 : 0);
  let dcg = 0, hits = 0;
  top.forEach((i, r) => { hits += rel(i); dcg += rel(i) / Math.log2(r + 2); });
  let nRel = 0;
  for (const i of unseen) nRel += rel(i);
  let idcg = 0;
  for (let r = 0; r < Math.min(20, nRel); r++) idcg += 1 / Math.log2(r + 2);
  // AUC by rank-sum.
  const order = [...unseen].sort((a, b) => st.mean[a] - st.mean[b]);
  let rankSum = 0;
  order.forEach((i, r) => { if (rel(i)) rankSum += r + 1; });
  const nNeg = unseen.length - nRel;
  const auc = nRel && nNeg ? (rankSum - (nRel * (nRel + 1)) / 2) / (nRel * nNeg) : 0.5;
  const div = rankDiverse(index, st.mean, unseen, 20, 0.35, st.cfg.rerank);
  const sets = p.modes.map((m) => new Set(m));
  const covered = sets.filter((s) => div.filter((i) => s.has(i)).length >= 2).length;
  return {
    p20: hits / 20,
    ndcg20: idcg ? dcg / idcg : 0,
    auc,
    modeRecall: covered / sets.length,
    ild20: ild(index, div),
    p20div: div.filter((i) => rel(i)).length / 20,
    modesFound: st.modes.length,
  };
}

export interface SessionResult {
  /** Metrics at each time checkpoint. */
  at: Metrics[];
  likeRate: number;
  stepMs: number;
  asks: number;
}

/** Run one simulated onboarding session. `noise` is the temperature of the persona's choices. */
export function runSession(arm: Arm, p: Persona, seed: number, noise: number, horizon = CHECKPOINTS[CHECKPOINTS.length - 1]): SessionResult {
  const index = loadIndex(arm.space, arm.features, arm.facetSpace);
  const rng = new RNG(seed * 7919 + p.id);
  const events: TasteEvent[] = [];
  const at: Metrics[] = [];
  let t = 0, likes = 0, shown = 0, ms = 0, asks = 0;
  let next = 0;
  const state = () => {
    const st = computeState(index, events, undefined, arm.policy);
    if (arm.rocchio) st.mean = rocchioScores(index, events);
    return st;
  };
  let st = state();
  while (next < CHECKPOINTS.length && CHECKPOINTS[next] <= horizon) {
    const t0 = performance.now();
    let ask = chooseAsk(st, arm.mode, seed);
    if (arm.rocchio && ask.kind === "swipe") {
      // ε-greedy on the Rocchio score.
      const cands = index.items.map((_, i) => i).filter((i) => !st.seen.has(i));
      ask = { kind: "swipe", queue: [rng.next() < 0.2 ? cands[rng.int(cands.length)] : topK(st.mean, cands, 1)[0]] };
    }
    ms += performance.now() - t0;
    asks++;
    let cost: number;
    if (ask.kind === "grid") {
      const picked = ask.items.filter((i) => rng.next() < GRID.attention && rng.next() < sigmoid(p.u[i] / noise));
      events.push({ t: "grid", shown: ask.items, picked });
      likes += picked.length; shown += ask.items.length;
      cost = COST.grid(ask.items.length);
    } else if (ask.kind === "duel") {
      const aWins = rng.next() < sigmoid((p.u[ask.a] - p.u[ask.b]) / noise);
      events.push({ t: "duel", win: aWins ? ask.a : ask.b, lose: aWins ? ask.b : ask.a });
      cost = COST.duel;
    } else {
      const i = ask.queue[0];
      const like = rng.next() < sigmoid(p.u[i] / noise);
      events.push({ t: "swipe", item: i, v: like ? 1 : -1 });
      likes += like ? 1 : 0; shown++;
      cost = COST.swipe;
    }
    t += cost;
    const t1 = performance.now();
    st = state();
    ms += performance.now() - t1;
    let m: Metrics | null = null;
    while (next < CHECKPOINTS.length && t >= CHECKPOINTS[next]) {
      m ??= evaluate(st, p);
      at.push(m);
      next++;
    }
  }
  return { at, likeRate: shown ? likes / shown : 0, stepMs: ms / asks, asks };
}

export { cos };
