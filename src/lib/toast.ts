"use client";

import { useSyncExternalStore } from "react";

export interface Toast {
  id: number;
  message: string;
}

const LIFETIME_MS = 4200;

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const NONE: Toast[] = [];

function emit(next: Toast[]) {
  toasts = next;
  listeners.forEach((notify) => notify());
}

/** Shows a short, self-dismissing notice. Identical messages are not stacked. */
export function toast(message: string) {
  if (toasts.some((t) => t.message === message)) return;
  const id = nextId++;
  emit([...toasts, { id, message }]);
  setTimeout(() => emit(toasts.filter((t) => t.id !== id)), LIFETIME_MS);
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => toasts,
    () => NONE,
  );
}
