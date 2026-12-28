"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { CheckIcon, CrossIcon } from "@/components/icons";
import { PieceCaption, PieceImage } from "@/components/Piece";
import { useWidth } from "@/lib/hooks";
import type { Item, Rec } from "@/lib/types";

interface RecGridProps {
  recs: Rec[];
  /** Resolves a catalog index from `because` to its piece. */
  resolve: (index: number) => Item | undefined;
  /** Mode id → the facet number used on the profile page. */
  facetNumbers: Map<string, number>;
  /** Pieces liked from this grid, awaiting the next reorder. */
  liked: ReadonlySet<number>;
  onOpen: (rec: Rec) => void;
  onReact: (rec: Rec, v: 1 | -1) => void;
}

const GAP = 16;
const CAPTION = 62;

function columnCount(width: number): number {
  if (width < 520) return 2;
  if (width < 860) return 3;
  if (width < 1180) return 4;
  if (width < 1440) return 5;
  return 6;
}

interface Slot {
  x: number;
  y: number;
  width: number;
  imageHeight: number;
}

/**
 * Masonry by shortest column, computed in JS so that every tile has an explicit
 * position. That lets a re-ranking animate: tiles glide to their new places.
 */
function layOut(recs: Rec[], width: number): { slots: Slot[]; height: number } {
  const columns = columnCount(width);
  const tile = (width - GAP * (columns - 1)) / columns;
  const heights = new Array<number>(columns).fill(0);
  const slots = recs.map((rec) => {
    const column = heights.indexOf(Math.min(...heights));
    // Clamp extreme proportions so one very tall piece cannot dominate a column.
    const ratio = Math.min(1.6, Math.max(0.66, rec.h / rec.w));
    const slot = { x: column * (tile + GAP), y: heights[column], width: tile, imageHeight: Math.round(tile * ratio) };
    heights[column] += slot.imageHeight + CAPTION + GAP;
    return slot;
  });
  return { slots, height: Math.max(0, ...heights) };
}

export function RecGrid({ recs, resolve, facetNumbers, liked, onOpen, onReact }: RecGridProps) {
  const [ref, width] = useWidth<HTMLUListElement>();
  const still = useReducedMotion();
  const { slots, height } = useMemo(() => layOut(recs, width), [recs, width]);

  return (
    <ul ref={ref} className="relative" style={{ height }}>
      <AnimatePresence initial={false}>
        {width > 0 &&
          recs.map((rec, k) => {
            const slot = slots[k];
            return (
              <motion.li
                key={rec.i}
                className="absolute left-0 top-0"
                style={{ width: slot.width }}
                initial={{ opacity: 0, x: slot.x, y: slot.y + 12 }}
                animate={{ opacity: 1, x: slot.x, y: slot.y }}
                exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18 } }}
                transition={
                  still ? { duration: 0 } : { type: "spring", stiffness: 190, damping: 27, opacity: { duration: 0.3 } }
                }
              >
                <RecTile
                  rec={rec}
                  imageHeight={slot.imageHeight}
                  because={rec.because.map(resolve).filter((it): it is Item => Boolean(it))}
                  facet={rec.mode ? facetNumbers.get(rec.mode) : undefined}
                  liked={liked.has(rec.i)}
                  onOpen={() => onOpen(rec)}
                  onReact={(v) => onReact(rec, v)}
                />
              </motion.li>
            );
          })}
      </AnimatePresence>
    </ul>
  );
}

interface RecTileProps {
  rec: Rec;
  imageHeight: number;
  because: Item[];
  facet: number | undefined;
  liked: boolean;
  onOpen: () => void;
  onReact: (v: 1 | -1) => void;
}

function RecTile({ rec, imageHeight, because, facet, liked, onOpen, onReact }: RecTileProps) {
  return (
    <article className="group">
      <div className="relative">
        <button onClick={onOpen} aria-label={`Details: ${rec.title}`} className="block w-full" style={{ height: imageHeight }}>
          <PieceImage item={rec} frame={null} className="h-full w-full transition-[filter] duration-200 group-hover:brightness-[0.97]" />
        </button>
        {liked && <span aria-hidden className="pointer-events-none absolute inset-0 border-2 border-accent" />}
        {facet !== undefined && (
          <span
            title={`From facet ${facet} of your taste`}
            className="absolute left-1.5 top-1.5 grid h-[1.125rem] w-[1.125rem] place-items-center rounded-full bg-ink font-mono text-[0.625rem] text-paper"
          >
            <span className="sr-only">Facet </span>
            {facet}
          </span>
        )}
        {because.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex translate-y-1 items-center gap-2 bg-paper-raised/95 px-2 py-1.5 opacity-0 transition duration-200 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100">
            <span className="meta text-[0.5625rem] leading-tight">
              Because
              <br />
              you liked
            </span>
            <span className="flex gap-1">
              {because.map((item) => (
                <PieceImage key={item.i} item={item} className="h-8 w-8" />
              ))}
            </span>
          </div>
        )}
      </div>
      <div className="flex items-start justify-between gap-1 pt-2">
        <PieceCaption item={rec} />
        <div className="flex shrink-0 text-ink-soft">
          <button onClick={() => onReact(-1)} aria-label={`Pass on ${rec.title}`} title="Not for me" className="p-1.5 transition-colors hover:text-ink">
            <CrossIcon size={15} />
          </button>
          <button
            onClick={() => onReact(1)}
            aria-label={`Like ${rec.title}`}
            title="More like this"
            className={`p-1.5 transition-colors hover:text-accent ${liked ? "text-accent" : ""}`}
          >
            <CheckIcon size={15} />
          </button>
        </div>
      </div>
    </article>
  );
}
