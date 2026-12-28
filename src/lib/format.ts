import type { Item, TasteEvent } from "./types";

/** "Maker · date", skipping whatever the record lacks. */
export function byline(item: Item): string {
  return [item.maker, item.date].filter(Boolean).join(" · ");
}

export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** Decodes the engine's score field: one byte per catalog item, 128 = neutral. */
export function decodeScores(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Strongest explicit reaction per item: 2 love, 1 like or pick, -1 pass. Unpicked moodboard pieces are left unmarked. */
export function reactionsByItem(events: TasteEvent[]): Map<number, number> {
  const out = new Map<number, number>();
  const mark = (item: number, v: number) => {
    const prev = out.get(item);
    if (prev === undefined || Math.abs(v) >= Math.abs(prev)) out.set(item, v);
  };
  for (const e of events) {
    if (e.t === "swipe") mark(e.item, e.v);
    else if (e.t === "duel") {
      mark(e.win, 1);
      mark(e.lose, -1);
    } else if (e.t === "grid") {
      for (const i of e.picked) mark(i, 1);
    }
  }
  return out;
}

export function preloadImages(items: Item[]) {
  for (const item of items) {
    const img = new Image();
    img.decoding = "async";
    img.src = item.img;
  }
}
