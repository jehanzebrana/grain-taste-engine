"use client";

import { AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import type { MotionValue, PanInfo } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { CheckIcon, CrossIcon, HeartIcon } from "@/components/icons";
import { PieceImage } from "@/components/Piece";
import { byline } from "@/lib/format";
import { useHotkeys } from "@/lib/hooks";
import type { Ask, Item, TasteEvent } from "@/lib/types";

interface SwipeDeckProps {
  ask: Extract<Ask, { kind: "swipe" }>;
  onAnswer: (event: TasteEvent) => void;
}

type Verdict = 1 | -1 | 2;
type Direction = { x: number; y: number };

const DIRECTION: Record<Verdict, Direction> = { 1: { x: 1, y: 0 }, [-1]: { x: -1, y: 0 }, 2: { x: 0, y: -1 } };
const COMMIT_DISTANCE = 110;
const COMMIT_VELOCITY = 650;
const VISIBLE = 3;
/** Portrait by default; square on short screens so the whole deck and its controls stay in view. */
const IMAGE_SHAPE = "aspect-[4/5] [@media(max-height:840px)]:aspect-square";

/** One piece at a time: drag, tap a button, or use the arrow keys. */
export function SwipeDeck({ ask, onAnswer }: SwipeDeckProps) {
  const [exit, setExit] = useState<Direction>({ x: 1, y: 0 });
  const top: Item | undefined = ask.queue[0];
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = performance.now();
  }, [top?.i]);

  const commit = (v: Verdict) => {
    if (!top) return;
    // Set in the same render that removes the card, so it leaves the way it was thrown.
    setExit(DIRECTION[v]);
    onAnswer({ t: "swipe", item: top.i, v, ms: Math.round(performance.now() - shownAt.current) });
  };

  useHotkeys({ ArrowRight: () => commit(1), ArrowLeft: () => commit(-1), ArrowUp: () => commit(2) });

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[21.5rem] [@media(max-height:800px)]:max-w-[17.5rem]">
        {/* Reserves the deck's footprint; the cards themselves are stacked absolutely. */}
        <div aria-hidden className="invisible">
          <CardFace item={top ?? null} />
        </div>
        {!top && (
          <div className="absolute inset-0 grid animate-breathe place-items-center border border-dashed border-rule">
            <p className="meta">Finding more pieces</p>
          </div>
        )}
        <AnimatePresence custom={exit}>
          {ask.queue
            .slice(0, VISIBLE)
            .map((item, depth) => <Card key={item.i} item={item} depth={depth} onCommit={commit} />)
            .reverse()}
        </AnimatePresence>
      </div>

      <div className="mt-11 flex items-end gap-6">
        <ActionButton label="Pass" shortcut="ArrowLeft" onClick={() => commit(-1)} disabled={!top}>
          <CrossIcon size={22} />
        </ActionButton>
        <ActionButton label="Love" shortcut="ArrowUp" onClick={() => commit(2)} disabled={!top} tone="accent" small>
          <HeartIcon size={18} />
        </ActionButton>
        <ActionButton label="Like" shortcut="ArrowRight" onClick={() => commit(1)} disabled={!top} tone="ink">
          <CheckIcon size={22} />
        </ActionButton>
      </div>
    </div>
  );
}

interface CardProps {
  item: Item;
  depth: number;
  onCommit: (v: Verdict) => void;
}

function Card({ item, depth, onCommit }: CardProps) {
  const still = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-260, 260], [-10, 10]);
  const likeOpacity = useTransform(x, [24, COMMIT_DISTANCE], [0, 1]);
  const passOpacity = useTransform(x, [-COMMIT_DISTANCE, -24], [1, 0]);
  const loveOpacity = useTransform(y, [-COMMIT_DISTANCE, -32], [1, 0]);
  const onTop = depth === 0;

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const { offset, velocity } = info;
    const upward = -offset.y > Math.abs(offset.x);
    if (upward && (offset.y < -COMMIT_DISTANCE || velocity.y < -COMMIT_VELOCITY)) onCommit(2);
    else if (offset.x > COMMIT_DISTANCE || velocity.x > COMMIT_VELOCITY) onCommit(1);
    else if (offset.x < -COMMIT_DISTANCE || velocity.x < -COMMIT_VELOCITY) onCommit(-1);
  };

  return (
    // Outer layer: the card's place in the stack. Inner layer: drag and the exit throw.
    <motion.div
      className="absolute inset-0"
      style={{ zIndex: VISIBLE - depth }}
      initial={{ scale: 0.9, y: 40, opacity: 0 }}
      animate={{ scale: 1 - depth * 0.05, y: depth * 16, opacity: 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
    >
      <motion.div
        className={`h-full touch-none ${onTop ? "cursor-grab active:cursor-grabbing" : ""}`}
        style={{ x, y, rotate }}
        drag={onTop}
        dragSnapToOrigin
        dragElastic={1}
        dragTransition={{ bounceStiffness: 420, bounceDamping: 26 }}
        onDragEnd={onDragEnd}
        whileDrag={{ scale: 1.02 }}
        variants={{
          thrown: (dir: Direction) =>
            still
              ? { opacity: 0, transition: { duration: 0.15 } }
              : {
                  x: dir.x * 460,
                  y: dir.y * 460 + Math.abs(dir.x) * 30,
                  rotate: dir.x * 16,
                  opacity: 0,
                  transition: { duration: 0.34, ease: [0.3, 0, 0.7, 0.4] },
                },
        }}
        exit="thrown"
      >
        <CardFace item={item} interactive={onTop}>
          <Stamp opacity={likeOpacity} className="left-4 -rotate-6 border-accent text-accent">
            Like
          </Stamp>
          <Stamp opacity={passOpacity} className="right-4 rotate-6 border-cool text-cool">
            Pass
          </Stamp>
          <Stamp opacity={loveOpacity} className="left-1/2 -translate-x-1/2 border-accent bg-accent text-paper-raised">
            Love
          </Stamp>
        </CardFace>
      </motion.div>
    </motion.div>
  );
}

function Stamp({
  opacity,
  className,
  children,
}: {
  opacity: MotionValue<number>;
  className: string;
  children: string;
}) {
  return (
    <motion.span
      aria-hidden
      style={{ opacity }}
      className={`meta pointer-events-none absolute top-4 border-2 bg-paper-raised px-2.5 py-1 text-sm font-medium ${className}`}
    >
      {children}
    </motion.span>
  );
}

interface CardFaceProps {
  item: Item | null;
  interactive?: boolean;
  children?: React.ReactNode;
}

function CardFace({ item, interactive = false, children }: CardFaceProps) {
  const showDetail = useDetail();
  return (
    <article className="relative flex h-full flex-col border border-rule bg-paper-raised p-2.5 shadow-[0_1px_0_#1c1a160a,0_18px_40px_-18px_#1c1a1640]">
      {item ? <PieceImage item={item} eager frame={0.8} className={IMAGE_SHAPE} /> : <div className={IMAGE_SHAPE} />}
      <div className="flex items-start justify-between gap-3 px-1 pb-1 pt-3">
        <div className="min-w-0">
          <h3 className="truncate font-display text-lg leading-snug">{item?.title ?? "\u00a0"}</h3>
          <p className="meta truncate">{(item && (byline(item) || item.category)) ?? "\u00a0"}</p>
          <p className="mt-0.5 truncate text-[0.8125rem] text-ink-soft">{item?.materials ?? "\u00a0"}</p>
        </div>
        {item && interactive && (
          <button
            onClick={() => showDetail({ item })}
            onPointerDownCapture={(e) => e.stopPropagation()}
            aria-label={`Details: ${item.title}`}
            className="link meta shrink-0 py-1 text-ink"
          >
            Details
          </button>
        )}
      </div>
      {children}
    </article>
  );
}

interface ActionButtonProps {
  label: string;
  shortcut: string;
  onClick: () => void;
  disabled: boolean;
  tone?: "quiet" | "ink" | "accent";
  small?: boolean;
  children: React.ReactNode;
}

function ActionButton({ label, shortcut, onClick, disabled, tone = "quiet", small = false, children }: ActionButtonProps) {
  const tones = {
    quiet: "border-ink/30 hover:border-ink",
    ink: "border-ink bg-ink text-paper hover:border-accent hover:bg-accent",
    accent: "border-accent/50 text-accent hover:bg-accent hover:text-paper-raised",
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      className="group flex flex-col items-center gap-2 disabled:opacity-40"
    >
      <span
        className={`grid place-items-center rounded-full border transition-all duration-150 group-active:scale-90 ${
          small ? "h-11 w-11" : "h-14 w-14"
        } ${tones[tone]}`}
      >
        {children}
      </span>
      <span className="meta">{label}</span>
    </button>
  );
}
