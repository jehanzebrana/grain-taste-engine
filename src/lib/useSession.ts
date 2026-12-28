"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "./analytics";
import { api } from "./api";
import { decodeScores, preloadImages } from "./format";
import { taste, useTaste } from "./store";
import { toast } from "./toast";
import type { Ask, Item, Progress, TasteEvent } from "./types";

export interface Session {
  /** What is on stage. Stays up after an answer until the engine's next ask replaces it. */
  ask: Ask | null;
  progress: Progress | null;
  scores: Uint8Array | null;
  status: "loading" | "ready" | "error";
  answer: (event: TasteEvent) => void;
  /** Undoes the latest reaction; `restore` puts a swiped piece back on top of the deck. */
  undo: (restore?: (index: number) => Item | undefined) => void;
  reset: () => void;
  retry: () => void;
}

/**
 * A fresh swipe queue only replaces cards the user cannot see yet: the card on
 * top stays put, everything behind it is swapped for the engine's newer choices.
 */
function mergeAsk(current: Ask | null, incoming: Ask): Ask {
  if (current?.kind !== "swipe" || incoming.kind !== "swipe" || current.queue.length === 0) return incoming;
  const top = current.queue[0];
  return { ...incoming, queue: [top, ...incoming.queue.filter((item) => item.i !== top.i)] };
}

function upcomingItems(ask: Ask): Item[] {
  if (ask.kind === "grid") return ask.items;
  if (ask.kind === "duel") return [ask.a, ask.b];
  return ask.queue;
}

/**
 * Drives the discover stage: every change to the log asks the engine what to
 * show next. Answers are applied optimistically and stale responses are dropped,
 * so the interface never waits on the network to move.
 */
export function useSession(): Session {
  const { events, edits, mode } = useTaste();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [scores, setScores] = useState<Uint8Array | null>(null);
  const [status, setStatus] = useState<Session["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const id = ++latest.current;
    const controller = new AbortController();
    setStatus("loading");
    api
      .next({ events, edits, mode, withMap: true }, controller.signal)
      .then((res) => {
        if (id !== latest.current) return;
        preloadImages(upcomingItems(res.ask));
        setAsk((current) => mergeAsk(current, res.ask));
        setProgress(res.progress);
        if (res.scores) setScores(decodeScores(res.scores));
        setStatus("ready");
      })
      .catch(() => {
        if (id !== latest.current || controller.signal.aborted) return;
        setStatus("error");
        toast("We lost the connection for a moment. Your picks are safe.");
      });
    return () => controller.abort();
  }, [events, edits, mode, attempt]);

  // Forcing a different interaction clears the stage straight away.
  const shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    setAsk(null);
  }, [mode]);

  const answer = useCallback((event: TasteEvent) => {
    if (event.t === "swipe") {
      setAsk((current) =>
        current?.kind === "swipe" ? { ...current, queue: current.queue.filter((it) => it.i !== event.item) } : current,
      );
    }
    taste.answer(event);
    track("answer", { kind: event.t, ms: "ms" in event ? event.ms : undefined });
  }, []);

  const undo = useCallback((restore?: (index: number) => Item | undefined) => {
    const undone = taste.undo();
    if (!undone) return;
    track("undo", { kind: undone.t });
    const back = undone.t === "swipe" ? restore?.(undone.item) : undefined;
    setAsk((current) =>
      back
        ? { kind: "swipe", prompt: current?.prompt ?? "", queue: [back, ...(current?.kind === "swipe" ? current.queue : [])] }
        : null,
    );
  }, []);

  const reset = useCallback(() => {
    taste.reset();
    track("reset");
    setAsk(null);
    setProgress(null);
    setScores(null);
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { ask, progress, scores, status, answer, undo, reset, retry };
}
