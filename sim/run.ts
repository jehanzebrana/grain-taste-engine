/**
 * Experiments.  npx tsx sim/run.ts <experiment> [--n 100] [--seeds 2]
 * Each writes data/lab/<experiment>.json, which the /lab page renders.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FeatureSpec, DEFAULT_HYPER, buildSpace } from "../src/engine/model";
import { DEFAULT_POLICY, PolicyConfig, nextAsk, recommend, buildProfile } from "../src/engine/session";
import type { TasteEvent } from "../src/lib/types";
import { Arm, CHECKPOINTS, COST, GRID, Metrics, Persona, loadIndex, loadPersonas, runSession } from "./lib";

const args = process.argv.slice(2);
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const N = flag("n", 100);
const SEEDS = flag("seeds", 2);
const NOISE = flag("noise", 0.5);
const strFlag = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
export const SPACE = strFlag("space", "siglip2-raw");
COST.perTile = flag("tilesec", 0.8);
GRID.attention = flag("attention", 1);
const SUFFIX = strFlag("suffix", "");

export const F: Record<string, FeatureSpec> = {
  linear: { kind: "linear", m: 0, lengthscale: 1, linearShare: 1, seed: 1 },
  rbf: { kind: "rff", m: 256, lengthscale: 1.0, linearShare: 0, seed: 1 },
  hybrid: { kind: "hybrid", m: 256, lengthscale: 1.0, linearShare: 0.3, seed: 1 },
};

const pol = (over: Partial<PolicyConfig> = {}): PolicyConfig => ({ ...DEFAULT_POLICY, lookahead: 1, ...over });
const arm = (name: string, over: Partial<Arm> = {}): Arm => ({ name, space: SPACE, features: F.rbf, policy: pol(), mode: "auto", ...over });

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const se = (a: number[]) => {
  const m = mean(a);
  return a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1) / a.length) : 0;
};

type Split = "tune" | "test";
function personas(split: Split, filter: (p: Persona) => boolean = () => true): Persona[] {
  // Deterministic shuffle so a subset is stratified across persona types.
  const mix = (id: number) => Math.imul(id + 11, 2654435761) >>> 0;
  return loadPersonas()
    .filter((p) => (p.id % 2 === 0) === (split === "tune") && filter(p))
    .sort((a, b) => mix(a.id) - mix(b.id))
    .slice(0, N);
}

const KEYS: (keyof Metrics)[] = ["p20", "ndcg20", "auc", "modeRecall", "ild20", "p20div", "modesFound"];

function runArm(a: Arm, ps: Persona[], noise = NOISE) {
  const t0 = Date.now();
  const rows: { p: Persona; r: ReturnType<typeof runSession> }[] = [];
  for (const p of ps) for (let s = 0; s < SEEDS; s++) rows.push({ p, r: runSession(a, p, s + 1, noise) });
  const summarise = (sel: typeof rows) => {
    const curves: Record<string, number[]> = {};
    const errs: Record<string, number[]> = {};
    for (const k of KEYS) {
      curves[k] = CHECKPOINTS.map((_, c) => +mean(sel.map((x) => x.r.at[c][k])).toFixed(4));
      errs[k] = CHECKPOINTS.map((_, c) => +se(sel.map((x) => x.r.at[c][k])).toFixed(4));
    }
    return { n: sel.length, curves, errs, likeRate: +mean(sel.map((x) => x.r.likeRate)).toFixed(3), stepMs: +mean(sel.map((x) => x.r.stepMs)).toFixed(2) };
  };
  const out = {
    name: a.name,
    all: summarise(rows),
    single: summarise(rows.filter((x) => x.p.modes.length === 1)),
    multi: summarise(rows.filter((x) => x.p.modes.length > 1)),
    byKind: Object.fromEntries((["meta", "dino", "text"] as const).map((k) => [k, summarise(rows.filter((x) => x.p.kind === k))])),
  };
  const c60 = CHECKPOINTS.indexOf(60);
  console.log(
    `${a.name.padEnd(34)} @60s  P@20 ${out.all.curves.p20[c60].toFixed(3)}  nDCG ${out.all.curves.ndcg20[c60].toFixed(3)}  AUC ${out.all.curves.auc[c60].toFixed(3)}  modeRecall(multi) ${out.multi.curves.modeRecall[c60]?.toFixed(3)}  ILD ${out.all.curves.ild20[c60].toFixed(3)}  like ${out.all.likeRate}  ${out.all.stepMs}ms  [${((Date.now() - t0) / 1000).toFixed(0)}s]`,
  );
  return out;
}

function save(name: string, body: object) {
  const dir = path.join(process.cwd(), "data", "lab");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}${SUFFIX}.json`), JSON.stringify({ experiment: name, checkpoints: CHECKPOINTS, noise: NOISE, seeds: SEEDS, space: SPACE, tileSeconds: COST.perTile, attention: GRID.attention, ...body }, null, 1));
  console.log(`→ data/lab/${name}${SUFFIX}.json`);
}

const swipeOnly = (rule: PolicyConfig["swipeRule"], over: Partial<PolicyConfig> = {}) => pol({ swipeRule: rule, probeEvery: 0, ...over });

const EXPERIMENTS: Record<string, () => void> = {
  /** Which embedding space carries taste? Metadata personas only (the others would favour their own encoder). */
  representation() {
    const ps = personas("test", (p) => p.kind === "meta");
    const names = ["clip-raw", "dinov2-raw", "siglip2-raw", "siglip2-cat", "siglip2-catdom", "siglip2-minus-dino", "siglip2+dinov2-catdom"];
    save("sim-representation", { arms: names.map((s) => runArm(arm(s, { space: s }), ps)) });
  },

  /** Which model? Same interactions policy family, different beliefs. Swipe-only with Thompson sampling to isolate the model. */
  model() {
    const ps = personas("test");
    const arms = [
      arm("Rocchio (relevance feedback)", { rocchio: true, mode: "swipe" }),
      arm("Bayesian linear", { features: F.linear, mode: "swipe", policy: swipeOnly("ts") }),
      arm("GP · RBF kernel", { features: F.rbf, mode: "swipe", policy: swipeOnly("ts") }),
      arm("GP · RBF, greedy", { features: F.rbf, mode: "swipe", policy: swipeOnly("greedy") }),
      arm("Bayesian linear, greedy", { features: F.linear, mode: "swipe", policy: swipeOnly("greedy") }),
      arm("GP · linear + RBF (hybrid)", { features: F.hybrid, mode: "swipe", policy: swipeOnly("ts") }),
      arm("RBF · logistic-Laplace", { features: F.rbf, mode: "swipe", policy: swipeOnly("ts", { hyper: { ...DEFAULT_HYPER, likelihood: "logistic" } }) }),
    ];
    save("sim-model", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** How to choose the next card (swipe-only). */
  acquisition() {
    const ps = personas("test");
    const rules: PolicyConfig["swipeRule"][] = ["random", "greedy", "ts", "ucb", "bald", "coverage-then-greedy"];
    const arms = rules.map((r) => arm(`swipe · ${r}`, { mode: "swipe", policy: swipeOnly(r) }));
    arms.push(arm("swipe · ts + periodic probe", { mode: "swipe", policy: swipeOnly("ts", { probeEvery: 5 }) }));
    save("sim-acquisition", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** Which duel rule (duel-only sessions). */
  duels() {
    const ps = personas("test");
    const rules: PolicyConfig["duelRule"][] = ["random", "dts", "eubo", "bald", "champion"];
    save("sim-duels", { arms: rules.map((r) => runArm(arm(`duel · ${r}`, { mode: "duel", policy: pol({ duelRule: r }) }), ps)) });
  },

  /** Interaction types at equal (assumed) attention budget, and staged hybrids. */
  interaction() {
    const ps = personas("test");
    const logit = { ...DEFAULT_HYPER, likelihood: "logistic" as const };
    const arms = [
      arm("swipe only", { mode: "swipe", policy: swipeOnly("ts") }),
      arm("duel only", { mode: "duel", policy: pol({ duelRule: "dts" }) }),
      arm("moodboard only", { mode: "grid", policy: pol({ laterGrid: "ts-batch" }) }),
      arm("moodboard ×1 → swipe", { policy: pol({ gridRounds: 1, duels: 0 }) }),
      arm("moodboard ×2 → swipe", { policy: pol({ gridRounds: 2, duels: 0 }) }),
      arm("moodboard ×3 → swipe", { policy: pol({ gridRounds: 3, duels: 0 }) }),
      arm("moodboard ×2 → duel ×6 → swipe", { policy: pol({ gridRounds: 2, duels: 6, duelRule: "dts" }) }),
      arm("moodboard only · 9 tiles", { mode: "grid", policy: pol({ gridSize: 9 }) }),
      arm("moodboard only · 16 tiles", { mode: "grid", policy: pol({ gridSize: 16 }) }),
      arm("moodboard only · DPP batches", { mode: "grid", policy: pol({ laterGrid: "dpp" }) }),
      arm("moodboard only · logistic", { mode: "grid", policy: pol({ hyper: logit }) }),
      arm("moodboard ×3 → swipe · logistic", { policy: pol({ gridRounds: 3, duels: 0, hyper: logit }) }),
    ];
    save("sim-interaction", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** How to compose adaptive moodboards. */
  grids() {
    const ps = personas("test");
    const arms = (["ts-batch", "dpp", "mixed", "random"] as const).map((r) => arm(`moodboards · ${r}`, { mode: "grid", policy: pol({ laterGrid: r }) }));
    arms.push(arm("moodboards · mixed · 16 tiles", { mode: "grid", policy: pol({ laterGrid: "mixed", gridSize: 16 }) }));
    arms.push(arm("moodboards ×4 (mixed) → swipe", { policy: pol({ laterGrid: "mixed", gridRounds: 4, duels: 0 }) }));
    save("sim-grids", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** The headline comparison again under a pessimistic view of moodboards (slower per tile, tiles get overlooked). */
  pessimistic() {
    const ps = personas("test");
    const arms = [
      arm("swipe only", { mode: "swipe", policy: swipeOnly("ts") }),
      arm("duel only", { mode: "duel", policy: pol({ duelRule: "dts" }) }),
      arm("moodboard only", { mode: "grid", policy: pol({ laterGrid: "ts-batch" }) }),
      arm("moodboard ×2 → swipe", { policy: pol({ gridRounds: 2, duels: 0 }) }),
    ];
    save("sim-pessimistic", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** Robustness to inconsistent users. */
  noise() {
    const ps = personas("test");
    const out: Record<string, unknown> = {};
    for (const noise of [0.25, 0.5, 1.0]) {
      console.log(`-- choice temperature ${noise}`);
      out[`T=${noise}`] = [
        runArm(arm("shipped policy"), ps, noise),
        runArm(arm("swipe · greedy", { mode: "swipe", policy: swipeOnly("greedy") }), ps, noise),
        runArm(arm("Rocchio", { rocchio: true, mode: "swipe" }), ps, noise),
      ];
    }
    save("sim-noise", { byNoise: out });
  },

  /** Hyper-parameter sweep on the tuning split. */
  tune() {
    const ps = personas("tune");
    const arms: Arm[] = [];
    for (const ls of [0.7, 1.0, 1.4])
      for (const share of [0, 0.3])
        arms.push(arm(`ℓ=${ls} lin=${share}`, { features: share ? { ...F.hybrid, lengthscale: ls, linearShare: share } : { ...F.rbf, lengthscale: ls } }));
    for (const ns of [0.2, 0.35, 0.6, 1.0])
      arms.push(arm(`noiseSwipe=${ns}`, { policy: pol({ hyper: { ...DEFAULT_HYPER, noiseSwipe: ns, noisePick: ns * 1.3, noiseDuel: ns * 1.7 } }) }));
    for (const [ut, un] of [[-0.3, 2.5], [-0.6, 1.2], [0, 50], [-1, 0.6]] as const)
      arms.push(arm(`unpicked ${ut}/${un}`, { policy: pol({ hyper: { ...DEFAULT_HYPER, unpickedTarget: ut, noiseUnpicked: un } }) }));
    for (const m of [64, 128, 512]) arms.push(arm(`rff m=${m}`, { features: { ...F.rbf, m } }));
    save("sim-tune", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** Diversity re-ranking and number-of-facets recovery on multi-taste personas. */
  diversity() {
    const ps = personas("test");
    const arms = [
      arm("MMR re-rank", { policy: pol({ rerank: "mmr" }) }),
      arm("DPP re-rank", { policy: pol({ rerank: "dpp" }) }),
      arm("linear model (single direction)", { features: F.linear }),
    ];
    for (const tau of [0.6, 0.8, 0.9]) arms.push(arm(`facets in taste space, τ=${tau}`, { policy: pol({ modes: { tau, maxModes: 4 } }) }));
    for (const tau of [0.7, 0.85, 0.95, 1.05])
      arms.push(arm(`facets in category-centred space, τ=${tau}`, { facetSpace: "siglip2-cat", policy: pol({ modes: { tau, maxModes: 4 } }) }));
    save("sim-diversity", { arms: arms.map((a) => runArm(a, ps)) });
  },

  /** Wall-clock cost of the online path vs. session length and catalog size. */
  latency() {
    const base = loadIndex(SPACE, F.hybrid);
    const p = loadPersonas()[1];
    const rows: object[] = [];
    const time = (fn: () => void, reps = 15) => {
      const ts: number[] = [];
      for (let r = 0; r < reps; r++) {
        const t0 = performance.now();
        fn();
        ts.push(performance.now() - t0);
      }
      ts.sort((a, b) => a - b);
      return { p50: +ts[Math.floor(reps / 2)].toFixed(2), p95: +ts[Math.floor(reps * 0.95)].toFixed(2) };
    };
    // Realistic logs of growing length.
    const logs: Record<number, TasteEvent[]> = {};
    for (const swipes of [0, 10, 40, 100, 200]) {
      const ev: TasteEvent[] = [];
      const ids = Array.from({ length: base.items.length }, (_, i) => i).sort((a, b) => ((a * 7919) % 1009) - ((b * 7919) % 1009));
      ev.push({ t: "grid", shown: ids.slice(0, 12), picked: ids.slice(0, 12).filter((i) => p.u[i] > 0 || i % 4 === 0) });
      for (let k = 0; k < 6; k++) ev.push({ t: "duel", win: ids[20 + 2 * k], lose: ids[21 + 2 * k] });
      for (let k = 0; k < swipes; k++) ev.push({ t: "swipe", item: ids[40 + k], v: k % 3 === 0 ? 1 : -1 });
      logs[swipes] = ev;
    }
    for (const [swipes, ev] of Object.entries(logs)) {
      rows.push({ catalog: base.items.length, events: ev.length, next: time(() => nextAsk(base, { events: ev, withMap: true })), recs: time(() => recommend(base, { events: ev, k: 48 })), profile: time(() => buildProfile(base, ev)) });
      console.log(rows[rows.length - 1]);
      void swipes;
    }
    // Catalog scaling: tile the embedding matrix with small perturbations.
    for (const mult of [10, 30]) {
      const { n, d, x } = base.space;
      const big = new Float32Array(n * mult * d);
      for (let r = 0; r < mult; r++)
        for (let i = 0; i < n * d; i++) big[r * n * d + i] = x[i] + (r ? 0.02 * Math.sin(i * 12.9898 + r) : 0);
      const items = Array.from({ length: n * mult }, (_, i) => ({ ...base.items[i % n], i }));
      const idx = { items, space: buildSpace(big, n * mult, d, F.hybrid), vocab: base.vocab };
      const ev = logs[40];
      rows.push({ catalog: n * mult, events: ev.length, next: time(() => nextAsk(idx, { events: ev }), 7), recs: time(() => recommend(idx, { events: ev, k: 48 }), 7) });
      console.log(rows[rows.length - 1]);
    }
    save("latency", { rows, node: process.version, note: "single thread, brute-force scoring of every item" });
  },
};

const which = args[0];
if (!which || !EXPERIMENTS[which]) {
  console.log("experiments:", Object.keys(EXPERIMENTS).join(", "));
  process.exit(1);
}
console.log(`# ${which}  (n=${N} personas × ${SEEDS} seeds, noise ${NOISE}, space ${SPACE})`);
EXPERIMENTS[which]();
