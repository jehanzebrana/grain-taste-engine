"use client";

import { useMemo } from "react";
import type { Profile } from "@/lib/types";

interface SteerPanelProps {
  vocabulary: Profile["vocabulary"];
  steer: Record<string, number>;
  /** Receives an updater so quick successive taps never work from a stale copy. */
  onSteer: (update: (steer: Record<string, number>) => Record<string, number>) => void;
}

/** Tap cycles a term: neutral → more → less → neutral. */
function nextNudge(current: number): number {
  return current === 0 ? 1 : current > 0 ? -1 : 0;
}

/**
 * Steering in plain words. Each term shows where the profile already leans
 * (the small bar beneath it) and lets the user push it either way.
 */
export function SteerPanel({ vocabulary, steer, onSteer }: SteerPanelProps) {
  const groups = useMemo(() => {
    const byGroup = new Map<string, Profile["vocabulary"]>();
    for (const entry of vocabulary) byGroup.set(entry.group, [...(byGroup.get(entry.group) ?? []), entry]);
    return [...byGroup];
  }, [vocabulary]);

  const cycle = (term: string) =>
    onSteer(({ [term]: current = 0, ...others }) => {
      const nudge = nextNudge(current);
      return nudge === 0 ? others : { ...others, [term]: nudge };
    });
  const active = Object.keys(steer).length;

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="max-w-[38rem] text-ink-soft">
          Tap a word once for more of it, twice for less, a third time to let it be. The bar under each word shows
          where you already lean.
        </p>
        <button onClick={() => onSteer(() => ({}))} disabled={active === 0} className="link meta disabled:opacity-0">
          Clear {active} {active === 1 ? "nudge" : "nudges"}
        </button>
      </div>
      <dl className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
        {groups.map(([group, terms]) => (
          <div key={group}>
            <dt className="meta border-b border-rule pb-2">{group}</dt>
            <dd className="mt-3 flex flex-wrap gap-2">
              {terms.map(({ term, lean }) => (
                <SteerChip key={term} term={term} lean={lean} nudge={steer[term] ?? 0} onCycle={() => cycle(term)} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function SteerChip({ term, lean, nudge, onCycle }: { term: string; lean: number; nudge: number; onCycle: () => void }) {
  const state = nudge > 0 ? "more" : nudge < 0 ? "less" : "neutral";
  const look = {
    more: "border-accent bg-accent text-paper-raised",
    less: "border-ink/50 text-ink-soft line-through decoration-ink/60",
    neutral: "border-rule hover:border-ink",
  }[state];
  const width = `${Math.min(1, Math.abs(lean)) * 100}%`;
  return (
    <button
      onClick={onCycle}
      aria-label={`${term}: ${state === "neutral" ? "no nudge" : state}. Activate to change.`}
      className={`relative border px-2.5 py-1 text-[0.875rem] transition-colors ${look}`}
    >
      <span aria-hidden className="mr-1 font-mono text-xs">
        {state === "more" ? "+" : state === "less" ? "−" : ""}
      </span>
      {term}
      <span
        aria-hidden
        className={`absolute -bottom-[4px] left-0 h-[2px] transition-all duration-500 ${lean >= 0 ? "bg-accent" : "bg-cool"}`}
        style={{ width }}
      />
    </button>
  );
}
