"use client";

import { useSyncExternalStore } from "react";
import type { AskKind, Edits, TasteEvent } from "./types";

export type ModePref = "auto" | AskKind;

export interface TasteState {
  events: TasteEvent[];
  edits: Edits;
  mode: ModePref;
}

const KEY = "grain.session.v1";
const EMPTY: TasteState = { events: [], edits: {}, mode: "auto" };

let state = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function parse(raw: string | null): TasteState {
  if (!raw) return EMPTY;
  try {
    const saved = JSON.parse(raw) as Partial<TasteState>;
    return {
      events: Array.isArray(saved.events) ? saved.events : [],
      edits: saved.edits ?? {},
      mode: saved.mode ?? "auto",
    };
  } catch {
    return EMPTY;
  }
}

function read(): TasteState {
  if (!loaded) {
    loaded = true;
    state = parse(window.localStorage.getItem(KEY));
  }
  return state;
}

function write(next: TasteState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the session simply lives in memory.
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  // Keep several open tabs on the same log.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    state = parse(e.newValue);
    notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** The interaction log and profile edits. The client owns them; the server is stateless. */
export const taste = {
  answer(event: TasteEvent) {
    const s = read();
    write({ ...s, events: [...s.events, event] });
  },
  /** Drops the latest event and returns it, so the caller can put the piece back. */
  undo(): TasteEvent | undefined {
    const s = read();
    const last = s.events.at(-1);
    if (last) write({ ...s, events: s.events.slice(0, -1) });
    return last;
  },
  removeEvent(index: number) {
    const s = read();
    write({ ...s, events: s.events.filter((_, i) => i !== index) });
  },
  setMode(mode: ModePref) {
    write({ ...read(), mode });
  },
  setEdits(update: (edits: Edits) => Edits) {
    const s = read();
    write({ ...s, edits: update(s.edits) });
  },
  reset() {
    write({ ...EMPTY, mode: read().mode });
  },
};

export function useTaste(): TasteState {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

const noop = () => () => undefined;

/** False on the server and during hydration, true once the saved session can be read. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/** Number of explicit judgements in a log (a moodboard round counts once). */
export function countReactions(events: TasteEvent[]): number {
  return events.filter((e) => e.t !== "duel_skip").length;
}
