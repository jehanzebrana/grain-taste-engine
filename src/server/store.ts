/**
 * Loads the precomputed index once per server instance.
 *
 * Offline (Python): images → embeddings → taste space → items.json / emb.f32 / vocab.
 * Online (here): read ~2 MB from disk, expand random features, keep in memory.
 * Nothing in the request path touches a model or a GPU.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Item } from "@/lib/types";
import type { Index } from "@/engine/index";
import { FeatureSpec, buildSpace } from "@/engine/model";

interface Meta {
  n: number;
  d: number;
  features: FeatureSpec;
  vocab: { term: string; group: string }[];
}

let cached: Index | null = null;

export function getIndex(): Index {
  if (cached) return cached;
  const dir = path.join(process.cwd(), "data", "index");
  const meta: Meta = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8"));
  const items: Item[] = JSON.parse(readFileSync(path.join(dir, "items.json"), "utf8"));
  const eb = readFileSync(path.join(dir, "emb.f32"));
  const x = new Float32Array(eb.buffer, eb.byteOffset, meta.n * meta.d).slice();
  const zb = readFileSync(path.join(dir, "vocab.i8"));
  const z = new Int8Array(zb.buffer, zb.byteOffset, meta.n * meta.vocab.length).slice();
  cached = { items, space: buildSpace(x, meta.n, meta.d, meta.features), vocab: { terms: meta.vocab, z } };
  return cached;
}
