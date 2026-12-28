"use client";

import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { PieceImage } from "@/components/Piece";
import { byline } from "@/lib/format";
import { useHotkeys } from "@/lib/hooks";
import type { Ask, Item, TasteEvent } from "@/lib/types";

interface DuelAskProps {
  ask: Extract<Ask, { kind: "duel" }>;
  onAnswer: (event: TasteEvent) => void;
}

type Side = "a" | "b";

/** Two pieces, one choice. The chosen side holds while the other falls away. */
export function DuelAsk({ ask, onAnswer }: DuelAskProps) {
  const [chosen, setChosen] = useState<Side | "skip" | null>(null);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = performance.now();
  }, []);

  const choose = (side: Side) => {
    if (chosen) return;
    setChosen(side);
    const [win, lose] = side === "a" ? [ask.a, ask.b] : [ask.b, ask.a];
    onAnswer({ t: "duel", win: win.i, lose: lose.i, ms: Math.round(performance.now() - shownAt.current) });
  };

  const skip = () => {
    if (chosen) return;
    setChosen("skip");
    onAnswer({ t: "duel_skip", a: ask.a.i, b: ask.b.i });
  };

  useHotkeys({ ArrowLeft: () => choose("a"), ArrowRight: () => choose("b"), ArrowDown: skip, s: skip });

  return (
    <div className="mx-auto max-w-3xl">
      <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3 sm:gap-6">
        <Contender item={ask.a} side="a" chosen={chosen} onChoose={choose} />
        <p aria-hidden className="display self-center pb-16 text-xl italic text-ink-soft sm:text-2xl">
          or
        </p>
        <Contender item={ask.b} side="b" chosen={chosen} onChoose={choose} />
      </div>
      <div className="mt-6 flex justify-center">
        <button onClick={skip} disabled={chosen !== null} className="link meta px-2 py-2 disabled:opacity-40">
          Can&rsquo;t choose
        </button>
      </div>
    </div>
  );
}

interface ContenderProps {
  item: Item;
  side: Side;
  chosen: Side | "skip" | null;
  onChoose: (side: Side) => void;
}

function Contender({ item, side, chosen, onChoose }: ContenderProps) {
  const showDetail = useDetail();
  const won = chosen === side;
  const lost = chosen !== null && !won;
  return (
    <motion.div
      initial={{ opacity: 0, x: side === "a" ? -24 : 24 }}
      animate={{ opacity: lost ? 0.25 : 1, x: 0, y: won ? -6 : 0, scale: lost ? 0.97 : 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 28 }}
      className="min-w-0"
    >
      <button
        onClick={() => onChoose(side)}
        disabled={chosen !== null}
        aria-label={`Choose ${item.title}`}
        className="group relative block w-full"
      >
        <PieceImage
          item={item}
          eager
          frame={0.8}
          className="aspect-[4/5] transition-[filter] duration-200 group-hover:brightness-[0.97]"
        />
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-0 border-2 transition-colors ${
            won ? "border-accent" : "border-transparent group-hover:border-ink/40"
          }`}
        />
      </button>
      <button
        onClick={() => showDetail({ item })}
        aria-label={`Details: ${item.title}`}
        className="mt-2.5 block w-full text-left"
      >
        <span className="block truncate font-display text-base leading-snug sm:text-lg">{item.title}</span>
        <span className="meta block truncate">{byline(item) || item.category}</span>
        {item.materials && (
          <span className="mt-0.5 hidden truncate text-[0.8125rem] text-ink-soft sm:block">{item.materials}</span>
        )}
      </button>
    </motion.div>
  );
}
