/**
 * Drive the real HTTP API as a simulated designer and print the profile it ends up with.
 *   npx tsx sim/replay.ts "velvet" [--asks 22] [--url http://localhost:3000]
 * Useful as an end-to-end smoke test and for eyeballing whether a known taste is described sensibly.
 */
import { writeFileSync } from "node:fs";
import type { NextResponse, Profile, RecsResponse, TasteEvent } from "../src/lib/types";
import { RNG } from "../src/engine/linalg";
import { loadPersonas } from "./lib";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : def);
const url = opt("url", "http://localhost:3000");
const asks = Number(opt("asks", "22"));
const query = (args[0] ?? "").toLowerCase();
const found = loadPersonas().find((p) => p.label.toLowerCase().includes(query));
if (!found) throw new Error(`no persona matching "${query}"`);
const persona = found;

const post = async <T>(path: string, body: unknown): Promise<T> =>
  (await fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<T>;
const rng = new RNG(3);
const likes = (i: number) => rng.next() < 1 / (1 + Math.exp(-persona.u[i] / 0.5));

async function main() {
  const events: TasteEvent[] = [];
  for (let k = 0; k < asks; k++) {
    const { ask, progress } = await post<NextResponse>("/api/next", { events });
    if (ask.kind === "grid") events.push({ t: "grid", shown: ask.items.map((x) => x.i), picked: ask.items.filter((x) => likes(x.i)).map((x) => x.i) });
    else if (ask.kind === "duel") {
      const a = persona.u[ask.a.i] >= persona.u[ask.b.i] ? ask.a : ask.b;
      events.push({ t: "duel", win: a.i, lose: a === ask.a ? ask.b.i : ask.a.i });
    } else events.push({ t: "swipe", item: ask.queue[0].i, v: likes(ask.queue[0].i) ? 1 : -1 });
    if (k === asks - 1) console.log(`after ${asks} asks: stage ${progress.stage}, confidence ${progress.confidence.toFixed(2)}, called ${progress.prequential.correct}/${progress.prequential.n}`);
  }

  const profile = await post<Profile>("/api/profile", { events });
  const recs = await post<RecsResponse>("/api/recs", { events, k: 20 });
  console.log(`persona: ${persona.label}  (${persona.modes.length} taste(s), ${persona.liked} pieces liked in truth)`);
  for (const m of profile.modes)
    console.log(`  facet ${m.id} share ${(m.share * 100).toFixed(0)}%  [${m.descriptors.map((d) => d.term).join(", ")}]  e.g. ${[m.medoid, ...m.liked].slice(0, 3).map((x) => x.title.slice(0, 34)).join(" | ")}`);
  console.log(`  avoid: [${profile.avoid.descriptors.map((d) => d.term).join(", ")}]`);
  console.log(`  top-20 recommendations truly liked: ${recs.items.filter((r) => persona.u[r.i] > 0).length}/20   engine ${recs.latencyMs} ms`);
  console.log(`  recs: ${recs.items.slice(0, 6).map((r) => r.title.slice(0, 30)).join(" | ")}`);
  if (args.includes("--out")) writeFileSync(opt("out", "events.json"), JSON.stringify(events));
}

main();
