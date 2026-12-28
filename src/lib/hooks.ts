"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { CatalogResponse } from "./types";

/** The whole catalog, shared by the map and anything that resolves item indices. */
export function useCatalog(): CatalogResponse | null {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .catalog()
      .then((c) => alive && setCatalog(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return catalog;
}

/** The value, but only after it has stopped changing for `delay` ms. */
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return settled;
}

/** Tracks an element's content-box width. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Global shortcuts for the current screen. Ignored while typing, with modifier
 * keys held, or when a dialog is open.
 */
export function useHotkeys(handlers: Record<string, () => void>, enabled = true) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable], [role='dialog']")) return;
      if (document.querySelector("[role='dialog']")) return;
      // Enter and Space belong to whichever control has focus.
      if ((e.key === "Enter" || e.key === " ") && target?.closest("button, a, [role='radio']")) return;
      const run = latest.current[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

export interface Latest<T> {
  /** The most recent successful result; kept on screen while a newer one loads. */
  data: T | null;
  status: "loading" | "ready" | "error";
  retry: () => void;
}

/**
 * Runs `fetcher(key)` whenever `key` changes and exposes only the newest
 * answer: superseded requests are aborted and their results ignored.
 */
export function useLatest<K, T>(key: K | null, fetcher: (key: K, signal: AbortSignal) => Promise<T>): Latest<T> {
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<Latest<T>["status"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const run = useRef(fetcher);
  useEffect(() => {
    run.current = fetcher;
  });
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    setStatus("loading");
    run
      .current(key, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    return () => controller.abort();
  }, [key, attempt]);
  return { data, status, retry: () => setAttempt((n) => n + 1) };
}
