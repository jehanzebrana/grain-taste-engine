/**
 * Turns an interaction log into answers: what to ask next, what the profile
 * looks like, and which pieces to recommend. Pure functions of (index, log,
 * edits) — the API routes are thin wrappers around these.
 */
import type {
  Ask,
  Descriptor,
  Edits,
  Item,
  Mode,
  NextRequest,
  NextResponse,
  Profile,
  Progress,
  Rec,
  RecsRequest,
  RecsResponse,
  TasteEvent,
} from "../lib/types";
import { Index, Z_SCALE } from "./index";
import { hashSeed, RNG } from "./linalg";
import { DEFAULT_HYPER, Hyper, Posterior, buildObs, fit, prefixWeights, prequential, scoreAll, seenItems } from "./model";
import { DEFAULT_MODE_OPTS, ModeFit, ModeOpts, applyModeWeights, findModes } from "./modes";
import { Ctx, DuelRule, GridRule, SwipeRule, cos, dppGreedy, mmr, pickDuel, pickGrid, pickSwipe, topK } from "./select";

export interface PolicyConfig {
  hyper: Hyper;
  modes: ModeOpts;
  gridSize: number;
  /** Moodboard rounds before moving on. */
  gridRounds: number;
  /** Duels before moving on to swipes. */
  duels: number;
  firstGrid: GridRule;
  laterGrid: GridRule;
  duelRule: DuelRule;
  swipeRule: SwipeRule;
  /** Every n-th swipe card is a deliberate probe outside the known taste (0 = never). */
  probeEvery: number;
  /** Swipe cards returned per request (look-ahead buffer for the UI). */
  lookahead: number;
  /** Re-ranker for recommendations. */
  rerank: "mmr" | "dpp";
  /** Strength of a "steer" nudge on the prior mean. */
  steerGain: number;
}

/**
 * Defaults chosen from the experiments in sim/ (see the Lab page for the evidence):
 * moodboards teach the model fastest per second of attention, so the session opens
 * with four of them — one spread across the whole catalog, then three that mix
 * confident guesses with deliberate exploration — and hands over to single-card
 * swipes for refinement. Duels learned slowest in every scenario tested, so they
 * are offered as a mode the designer can choose, not part of the default flow.
 */
export const DEFAULT_POLICY: PolicyConfig = {
  hyper: DEFAULT_HYPER,
  modes: DEFAULT_MODE_OPTS,
  gridSize: 12,
  gridRounds: 4,
  duels: 0,
  firstGrid: "coverage",
  laterGrid: "mixed",
  duelRule: "champion",
  swipeRule: "ts",
  probeEvery: 0,
  lookahead: 6,
  rerank: "mmr",
  steerGain: 0.3,
};

export interface State {
  index: Index;
  events: TasteEvent[];
  post: Posterior;
  /** Posterior mean with profile edits applied — the score used everywhere user-facing. */
  mean: Float32Array;
  modes: ModeFit[];
  seen: Set<number>;
  cfg: PolicyConfig;
}

function steerPrior(index: Index, edits: Edits | undefined, gain: number): Float32Array | null {
  const entries = Object.entries(edits?.steer ?? {}).filter(([, v]) => v !== 0);
  if (!entries.length) return null;
  const T = index.vocab.terms.length;
  const n = index.items.length;
  const prior = new Float32Array(n);
  for (const [term, v] of entries) {
    const t = index.vocab.terms.findIndex((x) => x.term === term);
    if (t < 0) continue;
    for (let i = 0; i < n; i++) prior[i] += (gain * v * index.vocab.z[i * T + t]) / Z_SCALE;
  }
  return prior;
}

/** Drop events that reference items outside the catalog (e.g. a stale log after a re-index). */
export function sanitise(events: TasteEvent[], n: number): TasteEvent[] {
  const ok = (i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n;
  return (Array.isArray(events) ? events : []).filter((e) => {
    if (!e || typeof e !== "object") return false;
    if (e.t === "swipe") return ok(e.item) && (e.v === 1 || e.v === -1 || e.v === 2);
    if (e.t === "duel") return ok(e.win) && ok(e.lose) && e.win !== e.lose;
    if (e.t === "duel_skip") return ok(e.a) && ok(e.b);
    if (e.t === "grid") return Array.isArray(e.shown) && Array.isArray(e.picked) && e.shown.every(ok) && e.picked.every(ok);
    return false;
  }).slice(-400);
}

export function computeState(index: Index, rawEvents: TasteEvent[], edits?: Edits, cfg: PolicyConfig = DEFAULT_POLICY): State {
  const events = sanitise(rawEvents, index.items.length);
  const prior = steerPrior(index, edits, cfg.steerGain);
  const post = fit(index.space, buildObs(events, cfg.hyper), cfg.hyper, prior);
  const base = scoreAll(index.space, post.w, prior);
  const modes = findModes(post, base, cfg.modes, index.facetX);
  const mean = applyModeWeights(base, modes, edits?.modeWeights);
  return { index, events, post, mean, modes, seen: seenItems(events), cfg };
}

const counts = (events: TasteEvent[]) => {
  let grid = 0, duel = 0, swipe = 0, picks = 0;
  for (const e of events) {
    if (e.t === "grid") { grid++; picks += e.picked.length; }
    else if (e.t === "duel" || e.t === "duel_skip") duel++;
    else swipe++;
  }
  return { grid, duel, swipe, picks, judged: swipe + duel + picks };
};

/** How much the top of the ranking moved because of the most recent three interactions. */
function stability(st: State): number {
  const { index, events, post } = st;
  if (events.length < 3) return 0;
  const k = 30;
  const all = index.items.map((_, i) => i);
  const now = topK(scoreAll(index.space, post.w, post.prior), all, k);
  const cutoff = events.length - 3;
  let p = post.n;
  while (p > 0 && post.obs[p - 1].ev >= cutoff) p--;
  const before = new Set(topK(scoreAll(index.space, prefixWeights(post, p), post.prior), all, k));
  return now.filter((i) => before.has(i)).length / k;
}

export function progress(st: State): Progress {
  const c = counts(st.events);
  const preq = prequential(st.post);
  const recent = preq.slice(-10);
  const nPos = st.post.obs.filter((o) => o.positive).length;
  const confidence = Math.min(1, nPos / 6) * stability(st);
  const { cfg } = st;
  const boarding = c.grid < cfg.gridRounds && c.swipe === 0;
  let stage: Progress["stage"] = c.grid === 0 && c.judged === 0 ? "explore" : boarding ? "contrast" : "refine";
  if ((c.judged >= 12 && confidence >= 0.6) || c.judged >= 45) stage = "ready";
  const note =
    stage === "explore"
      ? "Casting a wide net across the catalog to see what catches your eye."
      : stage === "contrast"
        ? "Mixing what we think you like with what we are still unsure about."
        : stage === "refine"
          ? st.modes.length > 1
            ? `Following ${st.modes.length} distinct threads in your taste, one piece at a time.`
            : "Following the thread, one piece at a time."
          : "Your profile has settled. Keep going to sharpen it, or take a look.";
  return {
    n: c.judged,
    confidence,
    prequential: {
      n: preq.length,
      correct: preq.filter((p) => p.correct).length,
      recent: recent.length >= 5 ? recent.filter((p) => p.correct).length / recent.length : null,
    },
    stage,
    note,
  };
}

function encodeScores(mean: Float32Array): string {
  const b = Buffer.alloc(mean.length);
  for (let i = 0; i < mean.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(128 + (mean[i] / 1.2) * 127)));
  return b.toString("base64");
}

export type RawAsk =
  | { kind: "grid"; items: number[] }
  | { kind: "duel"; a: number; b: number }
  | { kind: "swipe"; queue: number[] };

/** The policy itself, on item indices. Shared verbatim by the API and the experiment harness. */
export function chooseAsk(st: State, mode: NextRequest["mode"] = "auto", salt = 0): RawAsk {
  const { index, cfg } = st;
  const c = counts(st.events);
  const cands: number[] = [];
  for (let i = 0; i < index.items.length; i++) if (!st.seen.has(i)) cands.push(i);
  const rng = new RNG(hashSeed([salt, st.events.length, JSON.stringify(st.events.slice(-2))]));
  const ctx: Ctx = { space: index.space, post: st.post, mean: st.mean, cands, rng };

  let kind = mode && mode !== "auto" ? mode : undefined;
  if (!kind) kind = c.grid < cfg.gridRounds || (c.picks === 0 && c.grid < 4 && c.swipe === 0 && cfg.gridRounds > 0) ? "grid" : c.duel < cfg.duels ? "duel" : "swipe";

  if (kind === "grid") {
    const rule = st.post.obs.some((o) => o.positive) ? cfg.laterGrid : cfg.firstGrid;
    return { kind, items: pickGrid(ctx, rule, cfg.gridSize) };
  }
  if (kind === "duel") {
    const [a, b] = pickDuel(ctx, cfg.duelRule);
    return { kind, a, b };
  }
  const queue = pickSwipe(ctx, cfg.swipeRule, cfg.lookahead, c.judged);
  // Periodically slip in a far-from-everything probe so the session cannot tunnel into one cluster.
  if (cfg.probeEvery > 0 && c.swipe % cfg.probeEvery === cfg.probeEvery - 1) {
    const probe = pickGrid({ ...ctx, cands: cands.filter((i) => !queue.includes(i)) }, "coverage", 1)[0];
    if (probe !== undefined) queue.unshift(probe);
  }
  return { kind, queue: queue.slice(0, cfg.lookahead) };
}

export function nextAsk(index: Index, req: NextRequest, cfg: PolicyConfig = DEFAULT_POLICY): NextResponse {
  const t0 = performance.now();
  const st = computeState(index, req.events, req.edits, cfg);
  const raw = chooseAsk(st, req.mode);
  const item = (i: number): Item => index.items[i];
  const first = !st.events.some((e) => e.t === "grid");
  const ask: Ask =
    raw.kind === "grid"
      ? { kind: "grid", items: raw.items.map(item), prompt: first ? "Pick whatever speaks to you." : "And from these?" }
      : raw.kind === "duel"
        ? { kind: "duel", a: item(raw.a), b: item(raw.b), prompt: "Which pulls you more?" }
        : { kind: "swipe", queue: raw.queue.map(item), prompt: "Yes, no, or love?" };
  return {
    ask,
    progress: progress(st),
    scores: req.withMap ? encodeScores(st.mean) : undefined,
    latencyMs: Math.round((performance.now() - t0) * 10) / 10,
  };
}

/** Terms that most distinguish a weighted set of pieces from the catalog as a whole. */
export function describe(index: Index, weighted: [number, number][], k: number, sign = 1): Descriptor[] {
  const { terms, z } = index.vocab;
  const T = terms.length;
  if (!T || !weighted.length) return [];
  const acc = new Float64Array(T);
  let tot = 0;
  for (const [i, w] of weighted) {
    tot += w;
    for (let t = 0; t < T; t++) acc[t] += w * z[i * T + t];
  }
  // Mean of z-scores over n pieces has sd 1/√n under the null; rescale so sets of different size are comparable.
  const scale = Math.sqrt(Math.min(weighted.length, 12)) / (tot * Z_SCALE);
  const ranked = terms.map((t, i) => ({ ...t, z: acc[i] * scale * sign })).sort((a, b) => b.z - a.z);
  const out: Descriptor[] = [];
  const perGroup = new Map<string, number>();
  for (const d of ranked) {
    if (d.z < (out.length < 3 ? 0.6 : 1.1) || out.length >= k) break;
    const g = perGroup.get(d.group) ?? 0;
    if (g >= 2) continue;
    perGroup.set(d.group, g + 1);
    out.push({ term: d.term, group: d.group, z: Math.round(d.z * 100) / 100 });
  }
  return out;
}

const ERAS: [string, number, number][] = [
  ["Before 1700", -Infinity, 1700],
  ["1700s", 1700, 1800],
  ["1800–1849", 1800, 1850],
  ["1850–1899", 1850, 1900],
  ["1900–1949", 1900, 1950],
  ["1950 on", 1950, Infinity],
];
function eraOf(it: Item): string {
  if (it.year == null) return it.source === "abo" ? "In production" : "Undated";
  return ERAS.find(([, lo, hi]) => it.year! >= lo && it.year! < hi)![0];
}

export function buildProfile(index: Index, events: TasteEvent[], edits?: Edits, cfg: PolicyConfig = DEFAULT_POLICY): Profile {
  const t0 = performance.now();
  const st = computeState(index, events, edits, cfg);
  const { items } = index;
  const all = items.map((_, i) => i);
  const unseen = all.filter((i) => !st.seen.has(i));
  const totalMembers = st.modes.reduce((s, m) => s + m.members.length, 0) || 1;

  const modes: Mode[] = st.modes.map((mo) => {
    // Unseen pieces that this facet (and the profile overall) scores highly.
    const pool = topK(mo.contrib, unseen, 60).filter((i) => st.mean[i] > 0 || (edits?.modeWeights?.[mo.id] ?? 1) < 1);
    const similar = mmr(index.space, mo.contrib, pool, 8, 0.25);
    const weighted: [number, number][] = [...mo.members.map((i) => [i, 1] as [number, number]), ...similar.map((i) => [i, 0.5] as [number, number])];
    return {
      id: mo.id,
      share: mo.members.length / totalMembers,
      weight: edits?.modeWeights?.[mo.id] ?? 1,
      medoid: items[mo.medoid],
      liked: mo.members.filter((i) => i !== mo.medoid).slice(0, 9).map((i) => items[i]),
      similar: similar.map((i) => items[i]),
      descriptors: describe(index, weighted, 6),
      x: items[mo.medoid].x,
      y: items[mo.medoid].y,
    };
  });

  const passed = [...new Set(st.post.obs.filter((o) => !o.positive && o.b < 0 && o.y <= -1).map((o) => o.a))];
  const top = topK(st.mean, all, 100);
  const T = index.vocab.terms.length;
  const vocabulary = index.vocab.terms.map((t, ti) => {
    let s = 0;
    for (const i of top) s += index.vocab.z[i * T + ti];
    return { ...t, lean: st.post.n ? Math.round((s / top.length / Z_SCALE) * 100) / 100 : 0 };
  });

  const labels = [...ERAS.map((e) => e[0]), "In production", "Undated"];
  const eras = labels
    .map((label) => ({
      label,
      you: st.post.n ? top.filter((i) => eraOf(items[i]) === label).length / top.length : 0,
      catalog: all.filter((i) => eraOf(items[i]) === label).length / all.length,
    }))
    .filter((e) => e.catalog > 0.005);

  return {
    modes,
    avoid: { items: passed.slice(-12).reverse().map((i) => items[i]), descriptors: passed.length >= 3 ? describe(index, passed.map((i) => [i, 1]), 5) : [] },
    vocabulary,
    eras,
    progress: progress(st),
    scores: encodeScores(st.mean),
    latencyMs: Math.round((performance.now() - t0) * 10) / 10,
  };
}

/** Stable pseudo-random "house order" used when personalisation is off. */
function houseOrder(i: number): number {
  return (Math.imul(i + 1, 2654435761) >>> 0) / 4294967296;
}

export function ild(index: Index, list: number[]): number {
  if (list.length < 2) return 0;
  let s = 0;
  let c = 0;
  for (let a = 0; a < list.length; a++)
    for (let b = 0; b < a; b++) {
      s += 1 - cos(index.space, list[a], list[b]);
      c++;
    }
  return s / c;
}

/** Rank candidates by score, then re-rank the head for variety. */
export function rankDiverse(index: Index, scores: ArrayLike<number>, cands: number[], k: number, diversity: number, method: "mmr" | "dpp"): number[] {
  if (diversity <= 0.01) return topK(scores, cands, k);
  const pool = topK(scores, cands, Math.min(cands.length, Math.max(4 * k, 160)));
  return method === "dpp" ? dppGreedy(index.space, scores, pool, k, 6 * (1 - diversity) + 0.5) : mmr(index.space, scores, pool, k, 0.7 * diversity);
}

export function recommend(index: Index, req: RecsRequest, cfg: PolicyConfig = DEFAULT_POLICY): RecsResponse {
  const t0 = performance.now();
  const st = computeState(index, req.events, req.edits, cfg);
  const { items, space } = index;
  const f = req.filters ?? {};
  const k = Math.max(1, Math.min(req.k ?? 48, 120));
  const personalised = req.personalised !== false && st.post.n > 0;
  const mode = f.mode ? st.modes.find((m) => m.id === f.mode) : undefined;

  const cands: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!req.includeSeen && st.seen.has(i)) continue;
    if (f.category && it.category !== f.category) continue;
    if (f.source && it.source !== f.source) continue;
    if (f.yearMin != null && (it.year == null || it.year < f.yearMin)) continue;
    if (f.yearMax != null && (it.year == null || it.year > f.yearMax)) continue;
    cands.push(i);
  }

  let scores: ArrayLike<number>;
  if (!personalised) scores = Float32Array.from(items, (_, i) => houseOrder(i));
  else scores = mode ? mode.contrib : st.mean;
  const list = personalised
    ? rankDiverse(index, scores, cands, k, req.diversity ?? 0.35, cfg.rerank)
    : topK(scores, cands, k);

  // Attribution: which positive reactions contribute most to each recommendation.
  const { post } = st;
  const posObs = post.obs.map((o, i) => ({ o, i })).filter(({ o, i }) => o.positive && post.alpha[i] > 0);
  const recs: Rec[] = list.map((i) => {
    let because: number[] = [];
    let modeId: string | null = null;
    if (personalised) {
      const contribs = posObs
        .map(({ o, i: oi }) => {
          let s = 0;
          const row = oi * space.m;
          for (let j = 0; j < space.m; j++) s += post.A[row + j] * space.phi[i * space.m + j];
          return { item: o.a, c: post.alpha[oi] * s };
        })
        .filter((x) => x.c > 0.02)
        .sort((a, b) => b.c - a.c);
      because = [...new Set(contribs.map((x) => x.item))].slice(0, 3);
      let best = 0.05;
      for (const mo of st.modes)
        if (mo.contrib[i] > best) {
          best = mo.contrib[i];
          modeId = mo.id;
        }
    }
    return { ...items[i], score: personalised ? Math.round(st.mean[i] * 1000) / 1000 : 0, mode: modeId, because };
  });

  return { items: recs, total: cands.length, ild: Math.round(ild(index, list) * 1000) / 1000, latencyMs: Math.round((performance.now() - t0) * 10) / 10 };
}
