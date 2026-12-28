"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@/lib/types";
import { PieceCaption, PieceImage } from "./Piece";

export interface MapCentre {
  x: number;
  y: number;
  label: string;
}

interface TasteMapProps {
  items: Item[];
  /** One byte per item, 128 = neutral. Null draws the untouched catalog. */
  scores: Uint8Array | null;
  /** Item index → reaction (positive liked, negative passed); these dots are ringed. */
  reactions?: Map<number, number>;
  centres?: MapCentre[];
  variant?: "compact" | "large";
  onPick?: (item: Item) => void;
  className?: string;
}

const INK = [28, 26, 22];
const ACCENT = [168, 63, 38];
const COOL = [93, 111, 124];
const LEVELS = 12; // colour steps on each side of neutral
const CELL = 18; // spatial-index cell size, css px
const HIT_RADIUS = 11;

interface Layout {
  width: number;
  height: number;
  pad: number;
  px: Float32Array;
  py: Float32Array;
  /** Uniform grid of item indices for hit-testing. */
  cells: number[][];
  cols: number;
  rows: number;
}

function buildLayout(items: Item[], width: number, height: number, pad: number): Layout {
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  const px = new Float32Array(items.length);
  const py = new Float32Array(items.length);
  items.forEach((item, k) => {
    px[k] = pad + item.x * (width - pad * 2);
    py[k] = pad + item.y * (height - pad * 2);
    cells[Math.floor(py[k] / CELL) * cols + Math.floor(px[k] / CELL)]?.push(k);
  });
  return { width, height, pad, px, py, cells, cols, rows };
}

function nearest(layout: Layout, x: number, y: number): number {
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  let best = -1;
  let bestDist = HIT_RADIUS * HIT_RADIUS;
  for (let gy = Math.max(0, cy - 1); gy <= Math.min(layout.rows - 1, cy + 1); gy++) {
    for (let gx = Math.max(0, cx - 1); gx <= Math.min(layout.cols - 1, cx + 1); gx++) {
      for (const k of layout.cells[gy * layout.cols + gx]) {
        const d = (layout.px[k] - x) ** 2 + (layout.py[k] - y) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = k;
        }
      }
    }
  }
  return best;
}

/** Dot styles from most passed-over (level -LEVELS) through neutral (0) to most liked (+LEVELS). */
function dotStyle(level: number, base: number): { fill: string; radius: number } {
  const t = Math.abs(level) / LEVELS;
  const to = level > 0 ? ACCENT : COOL;
  const mix = INK.map((c, k) => Math.round(c + (to[k] - c) * Math.min(1, t * 1.6)));
  const alpha = level > 0 ? 0.2 + 0.8 * t : 0.2 + 0.25 * t;
  const radius = level > 0 ? base * (1 + 1.5 * t) : base * (1 - 0.3 * t);
  return { fill: `rgba(${mix.join(",")},${alpha.toFixed(3)})`, radius };
}

/**
 * Every catalog piece as a dot at its place in the taste space, tinted by how
 * strongly the profile predicts it will appeal. Scores ease towards new values,
 * so the terrain visibly forms as the user reacts.
 */
export function TasteMap({
  items,
  scores,
  reactions,
  centres,
  variant = "compact",
  onPick,
  className = "",
}: TasteMapProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [hover, setHover] = useState(-1);
  /** Displayed score per item in [-1, 1]; eases towards the latest `scores`. */
  const shown = useRef(new Float32Array(0));
  const frame = useRef(0);
  const large = variant === "large";

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setLayout(buildLayout(items, width, height, large ? 28 : 14));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [items, large]);

  const styles = useMemo(() => {
    const base = large ? 1.7 : 1.25;
    return Array.from({ length: LEVELS * 2 + 1 }, (_, k) => dotStyle(k - LEVELS, base));
  }, [large]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !layout) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (el.width !== Math.round(layout.width * dpr) || el.height !== Math.round(layout.height * dpr)) {
      el.width = Math.round(layout.width * dpr);
      el.height = Math.round(layout.height * dpr);
    }
    if (shown.current.length !== items.length) shown.current = new Float32Array(items.length);
    const current = shown.current;
    const level = new Int8Array(items.length);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = () => {
      // Ease every dot towards its target score; stop the loop once all have arrived.
      let moving = false;
      for (let k = 0; k < items.length; k++) {
        const target = scores && k < scores.length ? (scores[k] - 128) / 127 : 0;
        const gap = target - current[k];
        if (still || Math.abs(gap) < 0.004) current[k] = target;
        else {
          current[k] += gap * 0.09;
          moving = true;
        }
        level[k] = Math.round(Math.max(-1, Math.min(1, current[k])) * LEVELS);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, layout.width, layout.height);

      // One path per colour step, strongest likes last so they sit on top.
      for (let step = -LEVELS; step <= LEVELS; step++) {
        const { fill, radius } = styles[step + LEVELS];
        ctx.beginPath();
        for (let k = 0; k < items.length; k++) {
          if (level[k] !== step) continue;
          ctx.moveTo(layout.px[k] + radius, layout.py[k]);
          ctx.arc(layout.px[k], layout.py[k], radius, 0, Math.PI * 2);
        }
        ctx.fillStyle = fill;
        ctx.fill();
      }

      // Rings on pieces the user has reacted to: solid for liked, dashed for passed.
      ctx.lineWidth = 1;
      reactions?.forEach((v, k) => {
        if (k >= items.length) return;
        ctx.beginPath();
        ctx.setLineDash(v > 0 ? [] : [2, 2]);
        ctx.strokeStyle = v > 0 ? `rgb(${INK.join(",")})` : `rgba(${COOL.join(",")},0.9)`;
        ctx.arc(layout.px[k], layout.py[k], (large ? 5.5 : 4.5) + (v === 2 ? 1.5 : 0), 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Numbered flags at the centre of each facet of taste.
      const flag = large ? 11 : 8;
      ctx.font = `500 ${large ? 11 : 9}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      centres?.forEach((c) => {
        const x = layout.pad + c.x * (layout.width - layout.pad * 2);
        const y = layout.pad + c.y * (layout.height - layout.pad * 2);
        ctx.beginPath();
        ctx.arc(x, y, flag, 0, Math.PI * 2);
        ctx.fillStyle = `rgb(${INK.join(",")})`;
        ctx.fill();
        ctx.fillStyle = "#f4efe6";
        ctx.fillText(c.label, x, y + 0.5);
      });

      if (hover >= 0 && hover < items.length) {
        ctx.beginPath();
        ctx.arc(layout.px[hover], layout.py[hover], 7, 0, Math.PI * 2);
        ctx.strokeStyle = `rgb(${ACCENT.join(",")})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      frame.current = moving ? requestAnimationFrame(draw) : 0;
    };

    cancelAnimationFrame(frame.current);
    draw();
    return () => cancelAnimationFrame(frame.current);
  }, [items, scores, reactions, centres, layout, hover, styles, large]);

  const locate = (e: React.MouseEvent) => {
    if (!layout) return -1;
    const box = e.currentTarget.getBoundingClientRect();
    return nearest(layout, e.clientX - box.left, e.clientY - box.top);
  };

  const hovered = hover >= 0 ? items[hover] : null;
  const liked = scores ? scores.reduce((n, s) => n + (s > 160 ? 1 : 0), 0) : 0;

  return (
    <div ref={wrap} className={`relative ${large ? "aspect-[4/3] sm:aspect-[16/9]" : "aspect-square"} ${className}`}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Taste map: ${items.length} pieces arranged by visual similarity, ${liked} currently predicted to appeal to you.`}
        className={`absolute inset-0 h-full w-full ${hovered && onPick ? "cursor-pointer" : "cursor-crosshair"}`}
        onPointerMove={(e) => setHover(locate(e))}
        onPointerLeave={() => setHover(-1)}
        onClick={(e) => {
          const k = locate(e);
          if (k >= 0) onPick?.(items[k]);
        }}
      />
      {hovered && layout && (
        <div
          className="pointer-events-none absolute z-10 flex w-52 items-center gap-2.5 border border-rule bg-paper-raised p-1.5 shadow-lg"
          style={{
            left: Math.min(Math.max(layout.px[hover] - 104, 0), layout.width - 208),
            top: layout.py[hover] > 90 ? layout.py[hover] - 78 : layout.py[hover] + 16,
          }}
        >
          <PieceImage item={hovered} eager className="h-14 w-14 shrink-0" />
          <PieceCaption item={hovered} />
        </div>
      )}
    </div>
  );
}

/** Key for reading the map; shared by both variants. */
export function MapLegend({ className = "" }: { className?: string }) {
  return (
    <ul className={`meta flex flex-wrap items-center gap-x-4 gap-y-1 ${className}`}>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />
        Drawn to
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ink/25" />
        Undecided
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-cool/60" />
        Passed over
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="h-2.5 w-2.5 rounded-full border border-ink" />
        Your reactions
      </li>
    </ul>
  );
}
