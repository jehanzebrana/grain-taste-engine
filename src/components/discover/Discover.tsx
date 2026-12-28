"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback } from "react";
import { useCatalog, useHotkeys } from "@/lib/hooks";
import { taste, useTaste } from "@/lib/store";
import { useSession } from "@/lib/useSession";
import type { Ask } from "@/lib/types";
import { DuelAsk } from "./DuelAsk";
import { GridAsk } from "./GridAsk";
import { ModeSwitcher } from "./ModeSwitcher";
import { Rail } from "./Rail";
import { SwipeDeck } from "./SwipeDeck";

const SHORTCUTS: Record<Ask["kind"], [keys: string, action: string][]> = {
  grid: [
    ["Tab", "move"],
    ["Space", "choose"],
    ["↵", "continue"],
  ],
  duel: [
    ["←", "left"],
    ["→", "right"],
    ["S", "can't choose"],
  ],
  swipe: [
    ["←", "pass"],
    ["→", "like"],
    ["↑", "love"],
  ],
};

/** A stable identity per question, so the stage cross-fades only when the question changes. */
function askKey(ask: Ask): string {
  if (ask.kind === "grid") return `grid:${ask.items.map((it) => it.i).join(",")}`;
  if (ask.kind === "duel") return `duel:${ask.a.i}:${ask.b.i}`;
  return "swipe";
}

export function Discover() {
  const { events, mode } = useTaste();
  const session = useSession();
  const catalog = useCatalog();
  const { ask, status, undo: undoLast } = session;

  const undo = useCallback(() => undoLast((index) => catalog?.items[index]), [undoLast, catalog]);
  useHotkeys({ z: undo });

  return (
    <div className="mx-auto max-w-[1600px] lg:grid lg:grid-cols-[minmax(0,1fr)_21.5rem]">
      <section
        aria-label="Discover your taste"
        className="flex min-h-[calc(100dvh-3.5rem)] flex-col px-4 pb-20 pt-5 sm:px-8 lg:pb-8 lg:pt-8"
      >
        <header className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-1 lg:mb-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.h1
              key={ask?.prompt ?? "loading"}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2 }}
              className="display min-h-[1.1em] text-[1.7rem] sm:text-[2.6rem]"
            >
              {ask?.prompt ?? "\u00a0"}
            </motion.h1>
          </AnimatePresence>
          <ModeSwitcher value={mode} onChange={taste.setMode} />
        </header>

        <div className="flex flex-1 flex-col justify-center">
          <AnimatePresence mode="wait" initial={false}>
            {ask ? (
              <motion.div
                key={askKey(ask)}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                {ask.kind === "grid" && <GridAsk ask={ask} onAnswer={session.answer} />}
                {ask.kind === "duel" && <DuelAsk ask={ask} onAnswer={session.answer} />}
                {ask.kind === "swipe" && <SwipeDeck ask={ask} onAnswer={session.answer} />}
              </motion.div>
            ) : (
              <motion.div
                key="waiting"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid min-h-[40dvh] place-items-center"
              >
                {status === "error" ? (
                  <div className="text-center">
                    <p className="display text-2xl">We couldn&rsquo;t reach the catalog.</p>
                    <p className="mt-2 text-sm text-ink-soft">Everything you&rsquo;ve chosen so far is saved on this device.</p>
                    <button onClick={session.retry} className="btn btn-primary mt-5">
                      Try again
                    </button>
                  </div>
                ) : (
                  <p className="meta animate-breathe">Laying out pieces</p>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {ask && status === "error" && (
          <p className="meta mt-6 text-center">
            Connection lost.{" "}
            <button onClick={session.retry} className="link text-accent">
              Reconnect
            </button>
          </p>
        )}

        <footer className="mt-8 hidden min-h-6 items-center justify-center gap-5 lg:flex" aria-label="Keyboard shortcuts">
          {ask &&
            [...SHORTCUTS[ask.kind], ["Z", "undo"]].map(([keys, action]) => (
              <span key={action} className="meta flex items-center gap-1.5">
                <kbd className="kbd">{keys}</kbd>
                {action}
              </span>
            ))}
        </footer>
      </section>

      <Rail
        items={catalog?.items ?? null}
        scores={session.scores}
        events={events}
        progress={session.progress}
        onUndo={undo}
        onReset={session.reset}
      />
    </div>
  );
}
