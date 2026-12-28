/**
 * Taste facets ("modes").
 *
 * A designer rarely has one taste. Following PinnerSage (Pal et al., KDD 2020)
 * we cluster the pieces a user responded to positively and summarise every
 * cluster by a medoid — a real piece, not an averaged vector that may sit
 * between two styles and resemble neither. The number of facets is not fixed:
 * agglomeration stops at a distance threshold, with a small cap because a
 * session only contains a few dozen positives.
 *
 * Because the posterior mean is a sum of per-observation terms
 * (f(x) = Σ_i α_i · A_i·φ(x)), each facet owns an exact slice of the score.
 * That slice is what the profile's weight sliders scale.
 */
import { Posterior, Space, scoreAll } from "./model";

export interface ModeFit {
  id: string;
  /** Positively-judged items in this facet, earliest first. */
  members: number[];
  medoid: number;
  /** Facet's own slice of the weight vector. */
  w: Float32Array;
  /** Facet's contribution to every item's score (computed on first use). */
  readonly contrib: Float32Array;
}

export interface ModeOpts {
  /** Merge clusters while their average cosine distance is below this. */
  tau: number;
  maxModes: number;
}

export const DEFAULT_MODE_OPTS: ModeOpts = { tau: 0.8, maxModes: 4 };

type Sim = (i: number, j: number) => number;

/** Cosine similarity in whichever embedding facets are grouped in. */
function similarity(space: Space, facetX?: Float32Array): Sim {
  const x = facetX ?? space.x;
  const d = space.d;
  return (i, j) => {
    let s = 0;
    for (let k = 0; k < d; k++) s += x[i * d + k] * x[j * d + k];
    return s;
  };
}

/** Items with positive evidence, in first-seen order. A duel win only counts if the winner is itself predicted liked. */
export function positives(post: Posterior, mean: Float32Array): number[] {
  const out: number[] = [];
  for (const o of post.obs) {
    if (!o.positive) continue;
    if (o.b >= 0 && mean[o.a] <= 0) continue;
    if (!out.includes(o.a)) out.push(o.a);
  }
  return out;
}

/** Average-link agglomerative clustering on cosine distance. Returns clusters of indices into `items`. */
export function agglomerate(space: Space, items: number[], opts: ModeOpts, facetX?: Float32Array): number[][] {
  const cos = similarity(space, facetX);
  const p = items.length;
  const dist = new Float32Array(p * p);
  for (let i = 0; i < p; i++)
    for (let j = 0; j < i; j++) dist[i * p + j] = dist[j * p + i] = 1 - cos(items[i], items[j]);
  let clusters: number[][] = items.map((_, i) => [i]);
  const link = (a: number[], b: number[]) => {
    let s = 0;
    for (const i of a) for (const j of b) s += dist[i * p + j];
    return s / (a.length * b.length);
  };
  for (;;) {
    if (clusters.length <= 1) break;
    let bi = 0;
    let bj = 1;
    let best = Infinity;
    for (let i = 0; i < clusters.length; i++)
      for (let j = 0; j < i; j++) {
        const l = link(clusters[i], clusters[j]);
        if (l < best) {
          best = l;
          bi = i;
          bj = j;
        }
      }
    if (best > opts.tau && clusters.length <= opts.maxModes) break;
    clusters[bj] = clusters[bj].concat(clusters[bi]);
    clusters.splice(bi, 1);
  }
  // With enough evidence, a lone piece is an outlier rather than a facet of its own.
  if (p >= 6 && clusters.some((c) => c.length > 1)) clusters = clusters.filter((c) => c.length > 1);
  return clusters.map((c) => c.sort((a, b) => a - b)).sort((a, b) => b.length - a.length || a[0] - b[0]);
}

export function findModes(post: Posterior, mean: Float32Array, opts: ModeOpts = DEFAULT_MODE_OPTS, facetX?: Float32Array): ModeFit[] {
  const space = post.space;
  const cos = similarity(space, facetX);
  const pos = positives(post, mean);
  if (pos.length === 0) return [];
  const clusters = agglomerate(space, pos, opts, facetX);
  return clusters.map((c) => {
    const members = c.map((i) => pos[i]);
    let medoid = members[0];
    let best = -Infinity;
    for (const a of members) {
      let s = 0;
      for (const b of members) s += cos(a, b);
      if (s > best) {
        best = s;
        medoid = a;
      }
    }
    const set = new Set(members);
    const w = new Float32Array(space.m);
    post.obs.forEach((o, i) => {
      if (!o.positive || !set.has(o.a)) return;
      const a = post.alpha[i];
      const row = i * space.m;
      for (let k = 0; k < space.m; k++) w[k] += a * post.A[row + k];
    });
    // The earliest member is a stable handle for the facet across requests.
    let contrib: Float32Array | null = null;
    return {
      id: `f${members[0]}`,
      members,
      medoid,
      w,
      get contrib() {
        return (contrib ??= scoreAll(space, w));
      },
    };
  });
}

/** Apply per-facet multipliers from profile edits to the mean score. */
export function applyModeWeights(mean: Float32Array, modes: ModeFit[], weights: Record<string, number> | undefined): Float32Array {
  if (!weights) return mean;
  let out = mean;
  for (const mo of modes) {
    const g = weights[mo.id];
    if (g === undefined || g === 1) continue;
    if (out === mean) out = Float32Array.from(mean);
    for (let i = 0; i < out.length; i++) out[i] += (g - 1) * mo.contrib[i];
  }
  return out;
}
