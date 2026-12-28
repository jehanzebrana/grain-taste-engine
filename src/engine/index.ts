import type { Item } from "../lib/types";
import type { Space } from "./model";

/** Open-vocabulary descriptors: per-item z-scores of image–text similarity, quantised to int8 (z × 32). */
export interface Vocab {
  terms: { term: string; group: string }[];
  /** n × T, row-major. */
  z: Int8Array;
}

/** Everything precomputed offline that the online engine needs. */
export interface Index {
  items: Item[];
  space: Space;
  vocab: Vocab;
  /**
   * Optional second embedding (n×d, unit rows) used only to group likes into facets:
   * the category-centred space, where a gilded chair and a gilded mirror are neighbours.
   */
  facetX?: Float32Array;
}

export const Z_SCALE = 32;
