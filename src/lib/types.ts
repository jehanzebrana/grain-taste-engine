/**
 * Wire contract shared by the engine, the API routes and the UI.
 *
 * The backend is stateless: the client owns the interaction log (`TasteEvent[]`)
 * and sends it with every request. A session is at most a few hundred events, so
 * the whole posterior is recomputed from scratch in a few milliseconds — there
 * is no server-side session to lose, replay is trivial, and any event can be
 * undone by simply dropping it from the log.
 */

/** A catalog piece. `i` is its row in the embedding matrix. */
export interface Item {
  i: number;
  id: string;
  title: string;
  maker: string | null;
  date: string | null;
  year: number | null;
  category: string;
  materials: string | null;
  origin: string | null;
  dims: string | null;
  credit: string;
  url: string;
  /** Thumbnail path, e.g. /img/met-2022.webp */
  img: string;
  w: number;
  h: number;
  /** 2-D map position in [0,1] (UMAP of the taste space). */
  x: number;
  y: number;
  source: string;
}

export type TasteEvent =
  /** Swipe on one piece. 1 = like, -1 = pass, 2 = love. */
  | { t: "swipe"; item: number; v: 1 | -1 | 2; ms?: number }
  /** "Which speaks to you more?" */
  | { t: "duel"; win: number; lose: number; ms?: number }
  /** Shown a pair, declined to choose. Recorded so the pair is not shown again. */
  | { t: "duel_skip"; a: number; b: number }
  /** Moodboard round: `picked` ⊆ `shown`. */
  | { t: "grid"; shown: number[]; picked: number[]; ms?: number };

export type AskKind = "grid" | "duel" | "swipe";

export type Ask =
  | { kind: "grid"; items: Item[]; prompt: string }
  | { kind: "duel"; a: Item; b: Item; prompt: string }
  /** `queue[0]` is the next card; the rest are look-ahead so the UI never waits. */
  | { kind: "swipe"; queue: Item[]; prompt: string };

/** User edits to the learned profile. All optional, all reversible. */
export interface Edits {
  /** Mode id → multiplier in [0, 2]; 0 mutes that facet of taste. */
  modeWeights?: Record<string, number>;
  /** Vocabulary term → nudge in [-1, 1] ("more brass", "less ornate"). */
  steer?: Record<string, number>;
}

export interface Progress {
  /** Number of explicit judgements so far. */
  n: number;
  /** 0..1 — how settled the recommendations are (top-k stability between steps). */
  confidence: number;
  /** Predict-then-observe accuracy: did the model call each reaction before it happened? */
  prequential: { n: number; correct: number; recent: number | null };
  /** Stage the auto policy is in, for the stepper. */
  stage: "explore" | "contrast" | "refine" | "ready";
  /** Human-readable line about what the engine is doing right now. */
  note: string;
}

export interface NextRequest {
  events: TasteEvent[];
  /** "auto" lets the engine pick the interaction; otherwise force one. */
  mode?: "auto" | AskKind;
  edits?: Edits;
  /** Include the per-item score field for the live taste map. */
  withMap?: boolean;
}

export interface NextResponse {
  ask: Ask;
  progress: Progress;
  /** base64 Uint8Array, one byte per catalog item: posterior mean mapped to 0..255 (128 = neutral). */
  scores?: string;
  latencyMs: number;
}

export interface Descriptor {
  term: string;
  group: string;
  /** How distinctive the term is for this facet vs. the whole catalog (z-score). */
  z: number;
}

export interface Mode {
  id: string;
  /** Share of the user's positive taste mass, 0..1. */
  share: number;
  /** Current multiplier from `Edits.modeWeights` (default 1). */
  weight: number;
  medoid: Item;
  /** Pieces the user actually reacted positively to in this facet. */
  liked: Item[];
  /** Unseen pieces the engine predicts belong here. */
  similar: Item[];
  descriptors: Descriptor[];
  /** Map position of the facet centre, [0,1]. */
  x: number;
  y: number;
}

export interface Profile {
  modes: Mode[];
  /** What the user consistently passes on. */
  avoid: { items: Item[]; descriptors: Descriptor[] };
  /** Terms available for steering, grouped, with the current lean of the profile. */
  vocabulary: { term: string; group: string; lean: number }[];
  /** Era lean: share of predicted-liked pieces per period bucket vs catalog share. */
  eras: { label: string; you: number; catalog: number }[];
  progress: Progress;
  scores: string;
  latencyMs: number;
}

export interface RecFilters {
  category?: string;
  source?: string;
  yearMin?: number;
  yearMax?: number;
  /** Restrict to one taste facet. */
  mode?: string;
}

export interface RecsRequest {
  events: TasteEvent[];
  edits?: Edits;
  filters?: RecFilters;
  k?: number;
  /** 0 = pure relevance, 1 = maximum variety. */
  diversity?: number;
  /** false → unpersonalised baseline ordering, for side-by-side comparison. */
  personalised?: boolean;
  includeSeen?: boolean;
}

export interface Rec extends Item {
  score: number;
  /** Mode id this piece is attributed to, if any. */
  mode: string | null;
  /** Catalog indices of the reactions that most explain this recommendation. */
  because: number[];
}

export interface RecsResponse {
  items: Rec[];
  total: number;
  /** Intra-list diversity (mean pairwise cosine distance) of the returned list. */
  ild: number;
  latencyMs: number;
}

export interface CatalogResponse {
  items: Item[];
  categories: { key: string; n: number }[];
}
