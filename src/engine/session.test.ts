import { test } from "node:test";
import assert from "node:assert/strict";
import { RNG } from "./linalg";
import { buildSpace } from "./model";
import type { Index } from "./index";
import { DEFAULT_POLICY, buildProfile, chooseAsk, computeState, nextAsk, recommend, sanitise } from "./session";
import type { Item, TasteEvent } from "../lib/types";

/** Two well-separated clusters of 60 pieces each: items 0..59 "A" (chairs), 60..119 "B" (tables). */
function fixture(): Index {
  const n = 120, d = 8;
  const rng = new RNG(4);
  const x = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < d; k++) {
      x[i * d + k] = (k === (i < 60 ? 0 : 1) ? 1 : 0) + 0.25 * rng.normal();
      s += x[i * d + k] ** 2;
    }
    for (let k = 0; k < d; k++) x[i * d + k] /= Math.sqrt(s);
  }
  const items = Array.from({ length: n }, (_, i): Item => ({
    i, id: `t-${i}`, title: `Piece ${i}`, maker: null, date: null, year: i < 60 ? 1750 : 1950, category: i < 60 ? "chair" : "table",
    materials: null, origin: null, dims: null, credit: "", url: "", img: "", w: 1, h: 1, x: 0, y: 0, source: "test",
  }));
  const z = new Int8Array(n * 2);
  for (let i = 0; i < n; i++) { z[i * 2] = i < 60 ? 64 : -64; z[i * 2 + 1] = i < 60 ? -64 : 64; }
  const space = buildSpace(x, n, d, { kind: "rff", m: 64, lengthscale: 1, linearShare: 0, seed: 1 });
  return { items, space, vocab: { terms: [{ term: "carved", group: "surface" }, { term: "plain", group: "surface" }], z } };
}

const index = fixture();
const likesA: TasteEvent[] = [
  { t: "grid", shown: [0, 1, 2, 60, 61, 62], picked: [0, 1, 2] },
  { t: "swipe", item: 3, v: 1 },
  { t: "swipe", item: 63, v: -1 },
  { t: "duel", win: 4, lose: 64 },
  { t: "swipe", item: 5, v: 2 },
  { t: "swipe", item: 65, v: -1 },
];

test("sanitise drops malformed and out-of-range events", () => {
  const dirty = [
    { t: "swipe", item: 3, v: 1 },
    { t: "swipe", item: 999, v: 1 },
    { t: "swipe", item: 3, v: 7 },
    { t: "duel", win: 2, lose: 2 },
    { t: "grid", shown: [1, 2], picked: [500] },
    { t: "nonsense" },
    null,
  ] as unknown as TasteEvent[];
  assert.deepEqual(sanitise(dirty, index.items.length), [{ t: "swipe", item: 3, v: 1 }]);
});

test("the default flow is four moodboards, then swipes, and never repeats a piece", () => {
  const events: TasteEvent[] = [];
  const shown = new Set<number>();
  const kinds: string[] = [];
  for (let step = 0; step < 7; step++) {
    const ask = chooseAsk(computeState(index, events), "auto");
    kinds.push(ask.kind);
    const ids = ask.kind === "grid" ? ask.items : ask.kind === "swipe" ? [ask.queue[0]] : [ask.a, ask.b];
    for (const i of ids) {
      assert.ok(!shown.has(i), `piece ${i} shown twice`);
      shown.add(i);
    }
    if (ask.kind === "grid") events.push({ t: "grid", shown: ask.items, picked: ask.items.filter((i) => i < 60) });
    else if (ask.kind === "swipe") events.push({ t: "swipe", item: ask.queue[0], v: ask.queue[0] < 60 ? 1 : -1 });
  }
  assert.deepEqual(kinds, ["grid", "grid", "grid", "grid", "swipe", "swipe", "swipe"]);
});

test("a forced mode overrides the default flow", () => {
  const st = computeState(index, likesA);
  assert.equal(chooseAsk(st, "duel").kind, "duel");
  assert.equal(chooseAsk(st, "swipe").kind, "swipe");
  assert.equal(chooseAsk(st, "grid").kind, "grid");
});

test("the model learns the liked cluster", () => {
  const st = computeState(index, likesA);
  const mean = (lo: number, hi: number) => { let s = 0; for (let i = lo; i < hi; i++) s += st.mean[i]; return s / (hi - lo); };
  assert.ok(mean(0, 60) > 0.2 && mean(60, 120) < 0);
  const { items } = recommend(index, { events: likesA, k: 20, diversity: 0 });
  assert.ok(items.filter((r) => r.i < 60).length >= 18);
});

test("recommendations respect filters, exclude seen pieces and explain themselves", () => {
  const res = recommend(index, { events: likesA, k: 10, filters: { category: "table" } });
  assert.ok(res.items.length === 10 && res.items.every((r) => r.category === "table"));
  const seen = new Set([0, 1, 2, 3, 4, 5, 60, 61, 62, 63, 64, 65]);
  const all = recommend(index, { events: likesA, k: 30 });
  assert.ok(all.items.every((r) => !seen.has(r.i)));
  assert.ok(all.items[0].because.length > 0 && all.items[0].because.every((i) => i < 60));
  const years = recommend(index, { events: likesA, k: 10, filters: { yearMin: 1900 } });
  assert.ok(years.items.every((r) => r.year !== null && r.year >= 1900));
});

test("the unpersonalised baseline ignores the log", () => {
  const a = recommend(index, { events: likesA, k: 12, personalised: false, includeSeen: true });
  const b = recommend(index, { events: [], k: 12, personalised: false, includeSeen: true });
  assert.deepEqual(a.items.map((r) => r.i), b.items.map((r) => r.i));
});

test("more variety never lowers list diversity", () => {
  const focused = recommend(index, { events: likesA, k: 20, diversity: 0 });
  const varied = recommend(index, { events: likesA, k: 20, diversity: 1 });
  assert.ok(varied.ild >= focused.ild);
});

test("the profile finds two facets for two tastes and muting one removes its recommendations", () => {
  const both: TasteEvent[] = [
    { t: "grid", shown: [0, 1, 2, 60, 61, 62, 10, 70], picked: [0, 1, 2, 60, 61, 62] },
    { t: "swipe", item: 3, v: 1 },
    { t: "swipe", item: 63, v: 1 },
  ];
  const profile = buildProfile(index, both);
  assert.equal(profile.modes.length, 2);
  const tableFacet = profile.modes.find((m) => m.medoid.category === "table")!;
  assert.equal(tableFacet.descriptors[0]?.term, "plain");
  const muted = recommend(index, { events: both, k: 20, diversity: 0, edits: { modeWeights: { [tableFacet.id]: 0 } } });
  assert.ok(muted.items.filter((r) => r.category === "table").length <= 2);
});

test("steering toward a word shifts scores before any reaction", () => {
  const plain = computeState(index, [], { steer: { plain: 1 } });
  assert.ok(plain.mean[100] > plain.mean[10]);
});

test("progress reports the stage, and every response is deterministic for a given log", () => {
  assert.equal(nextAsk(index, { events: [] }).progress.stage, "explore");
  const one = nextAsk(index, { events: likesA, withMap: true });
  const two = nextAsk(index, { events: likesA, withMap: true });
  assert.equal(one.scores, two.scores);
  assert.deepEqual(one.ask, two.ask);
  assert.equal(Buffer.from(one.scores!, "base64").length, index.items.length);
  assert.equal(DEFAULT_POLICY.gridRounds, 4);
});
