"use client";

import { useId, useState } from "react";

/** Categorical slots, validated (CVD + contrast) against the paper surface. Fixed order, never cycled. */
export const SERIES = ["#a83f26", "#1f78b4", "#a08400", "#6a4ce2", "#008a5e"];
const MUTED = "#b9b1a1";

export interface Series {
  name: string;
  values: number[];
  errs?: number[];
  /** Highlighted series get a colour and an end label; the rest are drawn as grey context. */
  slot?: number;
}

interface LineChartProps {
  title: string;
  subtitle?: string;
  x: number[];
  xLabel: string;
  series: Series[];
  format?: (v: number) => string;
  yMin?: number;
  yMax?: number;
}

const fmt2 = (v: number) => v.toFixed(2);

export function LineChart({ title, subtitle, x, xLabel, series, format = fmt2, yMin, yMax }: LineChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const W = 640, H = 300, L = 44, R = 150, T = 12, B = 34;
  const all = series.flatMap((s) => s.values);
  const lo = yMin ?? Math.floor(Math.min(...all) * 10) / 10;
  const hi = yMax ?? Math.ceil(Math.max(...all) * 10) / 10;
  const sx = (v: number) => L + ((v - x[0]) / (x[x.length - 1] - x[0])) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const colour = (s: Series) => (s.slot === undefined ? MUTED : SERIES[s.slot]);
  const lit = series.filter((s) => s.slot !== undefined);

  // Nudge end labels apart so they never collide.
  const ends = lit.map((s) => ({ s, y: sy(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

  return (
    <figure className="border-t border-rule pt-4">
      <figcaption className="mb-3 flex items-baseline justify-between gap-4">
        <div>
          <div className="text-[0.95rem] font-medium">{title}</div>
          {subtitle && <div className="mt-0.5 text-[0.8125rem] text-ink-soft">{subtitle}</div>}
        </div>
        <button className="meta underline-offset-4 hover:underline" onClick={() => setTable((t) => !t)} aria-expanded={table} aria-controls={id}>
          {table ? "Chart" : "Table"}
        </button>
      </figcaption>
      {table ? (
        <div id={id} className="overflow-x-auto">
          <table className="w-full text-left text-[0.8125rem] tabular-nums">
            <thead>
              <tr className="meta">
                <th className="py-1 pr-4 font-normal">{xLabel}</th>
                {x.map((v) => <th key={v} className="py-1 pr-3 font-normal">{v}</th>)}
              </tr>
            </thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.name} className="border-t border-rule">
                  <td className="py-1 pr-4">{s.name}</td>
                  {s.values.map((v, i) => <td key={i} className="py-1 pr-3">{format(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div id={id} className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full"
            role="img"
            aria-label={`${title}. ${series.map((s) => `${s.name}: ${format(s.values[s.values.length - 1])}`).join("; ")}`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const px = ((e.clientX - r.left) / r.width) * W;
              let best = 0;
              x.forEach((v, i) => { if (Math.abs(sx(v) - px) < Math.abs(sx(x[best]) - px)) best = i; });
              setHover(best);
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} stroke="#1c1a16" strokeOpacity={0.08} />
                <text x={L - 8} y={sy(t) + 3.5} textAnchor="end" fontSize={10.5} fill="#5c564b" fontFamily="var(--font-mono)">{format(t)}</text>
              </g>
            ))}
            {x.map((v) => (
              <text key={v} x={sx(v)} y={H - B + 16} textAnchor="middle" fontSize={10.5} fill="#5c564b" fontFamily="var(--font-mono)">{v}</text>
            ))}
            <text x={(L + W - R) / 2} y={H - 2} textAnchor="middle" fontSize={10.5} fill="#8f887a" fontFamily="var(--font-mono)">{xLabel}</text>
            {hover !== null && <line x1={sx(x[hover])} x2={sx(x[hover])} y1={T} y2={H - B} stroke="#1c1a16" strokeOpacity={0.35} />}
            {[...series].sort((a, b) => (a.slot === undefined ? -1 : 1) - (b.slot === undefined ? -1 : 1)).map((s) => (
              <g key={s.name}>
                <polyline
                  fill="none"
                  stroke={colour(s)}
                  strokeWidth={s.slot === undefined ? 1.25 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={s.values.map((v, i) => `${sx(x[i])},${sy(v)}`).join(" ")}
                />
                {hover !== null && s.slot !== undefined && (
                  <circle cx={sx(x[hover])} cy={sy(s.values[hover])} r={4} fill={colour(s)} stroke="#faf7f1" strokeWidth={2} />
                )}
              </g>
            ))}
            {ends.map(({ s, y }) => (
              <g key={s.name}>
                <circle cx={W - R + 8} cy={y} r={3.5} fill={colour(s)} />
                <text x={W - R + 16} y={y + 3.5} fontSize={11} fill="#1c1a16">
                  {s.name.length > 24 ? s.name.slice(0, 23) + "…" : s.name}
                </text>
              </g>
            ))}
          </svg>
          {hover !== null && (
            <div
              className="pointer-events-none absolute top-2 z-10 min-w-44 border border-rule bg-paper-raised px-3 py-2 text-[0.75rem] shadow-sm"
              style={sx(x[hover]) > (W - R) / 2 ? { left: 48 } : { right: `${(R / W) * 100 + 1}%` }}
            >
              <div className="meta mb-1">{x[hover]} {xLabel}</div>
              {[...series].sort((a, b) => b.values[hover] - a.values[hover]).map((s) => (
                <div key={s.name} className="flex items-center justify-between gap-4 tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block size-2 rounded-full" style={{ background: colour(s) }} />
                    {s.name}
                  </span>
                  <span>{format(s.values[hover])}{s.errs ? <span className="text-ink-faint"> ±{s.errs[hover].toFixed(2)}</span> : null}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

interface BarsProps {
  title: string;
  subtitle?: string;
  rows: { name: string; value: number; err?: number; highlight?: boolean; note?: string }[];
  format?: (v: number) => string;
  max?: number;
}

/** Ranked horizontal bars with the value written on every row (single measure, so one hue). */
export function Bars({ title, subtitle, rows, format = fmt2, max }: BarsProps) {
  const top = max ?? Math.max(...rows.map((r) => r.value)) * 1.05;
  return (
    <figure className="border-t border-rule pt-4">
      <figcaption className="mb-3">
        <div className="text-[0.95rem] font-medium">{title}</div>
        {subtitle && <div className="mt-0.5 text-[0.8125rem] text-ink-soft">{subtitle}</div>}
      </figcaption>
      <div className="grid gap-[6px]">
        {rows.map((r) => (
          <div key={r.name} className="grid grid-cols-[minmax(9rem,15rem)_1fr_4.5rem] items-center gap-3 text-[0.8125rem]" title={r.note}>
            <div className={r.highlight ? "font-medium" : "text-ink-soft"}>{r.name}</div>
            <div className="h-3">
              <div className="h-full rounded-r-[4px]" style={{ width: `${Math.max(0, (r.value / top) * 100)}%`, background: r.highlight ? SERIES[0] : MUTED }} />
            </div>
            <div className="text-right tabular-nums">
              {format(r.value)}
              {r.err !== undefined && <span className="text-ink-faint"> ±{r.err.toFixed(2)}</span>}
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}
