"use client";

import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { CheckIcon } from "@/components/icons";
import { PieceImage } from "@/components/Piece";
import { byline } from "@/lib/format";
import { useHotkeys } from "@/lib/hooks";
import type { Ask, Item, TasteEvent } from "@/lib/types";

interface GridAskProps {
  ask: Extract<Ask, { kind: "grid" }>;
  onAnswer: (event: TasteEvent) => void;
}

/** Moodboard round: pick any number of pieces, including none. */
export function GridAsk({ ask, onAnswer }: GridAskProps) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [sent, setSent] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = performance.now();
  }, []);

  const toggle = (index: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(index)) next.add(index);
      return next;
    });

  const submit = () => {
    if (sent) return;
    setSent(true);
    onAnswer({
      t: "grid",
      shown: ask.items.map((it) => it.i),
      picked: [...picked],
      ms: Math.round(performance.now() - shownAt.current),
    });
  };

  useHotkeys({ Enter: submit });

  return (
    <div>
      <motion.ul
        className="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5 xl:grid-cols-6"
        initial="hidden"
        animate="shown"
        variants={{ shown: { transition: { staggerChildren: 0.035 } } }}
      >
        {ask.items.map((item) => (
          <motion.li
            key={item.i}
            variants={{ hidden: { opacity: 0, y: 14 }, shown: { opacity: 1, y: 0 } }}
            transition={{ type: "spring", stiffness: 260, damping: 26 }}
          >
            <Tile
              item={item}
              selected={picked.has(item.i)}
              dimmed={sent && !picked.has(item.i)}
              disabled={sent}
              onToggle={() => toggle(item.i)}
              onSubmit={submit}
            />
          </motion.li>
        ))}
      </motion.ul>

      <div className="sticky bottom-14 z-10 -mx-4 mt-6 flex items-center justify-between gap-4 border-t border-rule bg-paper/95 px-4 py-3 backdrop-blur-sm sm:mx-0 sm:px-0 lg:bottom-0">
        <p className="meta" aria-live="polite">
          {picked.size === 0 ? "Nothing chosen yet" : `${picked.size} chosen`}
        </p>
        <button onClick={submit} disabled={sent} className={`btn ${picked.size > 0 ? "btn-primary" : "btn-quiet"}`}>
          {picked.size > 0 ? "Continue" : "None of these"}
          <span className="kbd hidden border-current/30 bg-transparent text-current lg:inline-grid" aria-hidden>
            ↵
          </span>
        </button>
      </div>
    </div>
  );
}

interface TileProps {
  item: Item;
  selected: boolean;
  dimmed: boolean;
  disabled: boolean;
  onToggle: () => void;
  onSubmit: () => void;
}

function Tile({ item, selected, dimmed, disabled, onToggle, onSubmit }: TileProps) {
  const showDetail = useDetail();
  return (
    <div className={`transition-opacity duration-300 ${dimmed ? "opacity-30" : ""}`}>
      <button
        aria-pressed={selected}
        aria-label={`${item.title}${selected ? ", chosen" : ""}`}
        disabled={disabled}
        onClick={onToggle}
        // Space toggles the focused tile; Enter always means "continue", even right after a click.
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onSubmit();
        }}
        className="group relative block w-full"
      >
        <motion.div animate={{ scale: selected ? 0.93 : 1 }} transition={{ type: "spring", stiffness: 420, damping: 24 }}>
          <PieceImage
            item={item}
            eager
            className="aspect-square transition-[filter] duration-200 group-hover:brightness-[0.97]"
          />
        </motion.div>
        {/* The frame stays at full size while the piece presses in, like a mount around a print. */}
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-0 border-2 transition-colors duration-150 ${
            selected ? "border-accent" : "border-transparent"
          }`}
        />
        {selected && (
          <motion.span
            aria-hidden
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 22 }}
            className="absolute right-0 top-0 grid h-6 w-6 place-items-center bg-accent text-paper-raised"
          >
            <CheckIcon size={14} />
          </motion.span>
        )}
      </button>
      <button
        onClick={() => showDetail({ item })}
        aria-label={`Details: ${item.title}`}
        className="mt-1.5 block w-full text-left"
      >
        <span className="block truncate font-display text-[0.8125rem] leading-snug sm:text-[0.9rem]">{item.title}</span>
        <span className="meta block truncate text-[0.625rem]">{byline(item) || item.category}</span>
      </button>
    </div>
  );
}
