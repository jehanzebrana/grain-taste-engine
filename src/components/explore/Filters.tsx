"use client";

import { PieceImage } from "@/components/Piece";
import type { CatalogResponse, Mode } from "@/lib/types";

export interface ExploreSettings {
  category: string | null;
  /** Inclusive year bounds; a bound at the end of the scale means "no limit". */
  years: [number, number];
  mode: string | null;
  diversity: number;
  personalised: boolean;
}

export const YEAR_SCALE: [number, number] = [1500, 2030];
const YEAR_STEP = 10;

interface FiltersProps {
  settings: ExploreSettings;
  onChange: (patch: Partial<ExploreSettings>) => void;
  categories: CatalogResponse["categories"];
  modes: Mode[];
}

const chip = (active: boolean) =>
  `shrink-0 border px-2.5 py-1 text-[0.8125rem] capitalize transition-colors ${
    active ? "border-ink bg-ink text-paper" : "border-rule hover:border-ink"
  }`;

export function Filters({ settings, onChange, categories, modes }: FiltersProps) {
  const [from, to] = settings.years;
  const fromLabel = from <= YEAR_SCALE[0] ? "Earliest" : String(from);
  const toLabel = to >= YEAR_SCALE[1] ? "Today" : String(to);

  return (
    <div className="grid gap-x-10 gap-y-5 border-y border-rule py-5 lg:grid-cols-[minmax(0,1fr)_13rem_13rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div role="group" aria-label="Category" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          <button aria-pressed={settings.category === null} onClick={() => onChange({ category: null })} className={chip(settings.category === null)}>
            Everything
          </button>
          {categories.map(({ key, n }) => (
            <button
              key={key}
              aria-pressed={settings.category === key}
              onClick={() => onChange({ category: settings.category === key ? null : key })}
              className={chip(settings.category === key)}
            >
              {key} <span className="font-mono text-[0.6875rem] opacity-60">{n}</span>
            </button>
          ))}
        </div>

        {modes.length > 0 && (
          <div role="group" aria-label="Facet of your taste" className="flex flex-wrap items-center gap-2">
            <span className="meta mr-1">Facet</span>
            <button aria-pressed={settings.mode === null} onClick={() => onChange({ mode: null })} className={chip(settings.mode === null)}>
              All
            </button>
            {modes.map((mode, k) => {
              const active = settings.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  aria-pressed={active}
                  aria-label={`Facet ${k + 1}: ${mode.descriptors.slice(0, 2).map((d) => d.term).join(", ")}`}
                  title={mode.descriptors.slice(0, 3).map((d) => d.term).join(", ")}
                  onClick={() => onChange({ mode: active ? null : mode.id })}
                  className={`flex items-center gap-2 border py-0.5 pl-0.5 pr-2.5 transition-colors ${
                    active ? "border-ink bg-ink text-paper" : "border-rule hover:border-ink"
                  }`}
                >
                  <PieceImage item={mode.medoid} className="h-7 w-7" />
                  <span className="font-mono text-xs">{k + 1}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <fieldset>
        <legend className="meta flex w-full justify-between">
          <span>Era</span>
          <span className="text-ink">
            {fromLabel} to {toLabel}
          </span>
        </legend>
        <div className="relative mt-1 h-6">
          <input
            type="range"
            aria-label="Earliest year"
            className="slider slider-dual"
            min={YEAR_SCALE[0]}
            max={YEAR_SCALE[1]}
            step={YEAR_STEP}
            value={from}
            onChange={(e) => onChange({ years: [Math.min(Number(e.target.value), to - YEAR_STEP), to] })}
          />
          <input
            type="range"
            aria-label="Latest year"
            className="slider slider-dual"
            min={YEAR_SCALE[0]}
            max={YEAR_SCALE[1]}
            step={YEAR_STEP}
            value={to}
            onChange={(e) => onChange({ years: [from, Math.max(Number(e.target.value), from + YEAR_STEP)] })}
          />
        </div>
      </fieldset>

      <div className={settings.personalised ? "" : "opacity-40"}>
        <label htmlFor="diversity" className="meta flex justify-between">
          <span>Focused</span>
          <span>Varied</span>
        </label>
        <input
          id="diversity"
          type="range"
          aria-label="Variety of results, from focused to varied"
          className="slider mt-1"
          min={0}
          max={1}
          step={0.05}
          value={settings.diversity}
          disabled={!settings.personalised}
          onChange={(e) => onChange({ diversity: Number(e.target.value) })}
        />
      </div>
    </div>
  );
}

/** The switch that shows what the profile is doing: off gives the catalog's plain ordering. */
export function PersonalisedToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="group flex items-center gap-3 py-1"
    >
      <span className="meta text-ink">Through your eyes</span>
      <span
        aria-hidden
        className={`relative h-6 w-11 rounded-full border transition-colors ${on ? "border-accent bg-accent" : "border-ink/40"}`}
      >
        <span
          className={`absolute top-[3px] h-4 w-4 rounded-full transition-all duration-200 ease-out-soft ${
            on ? "left-[23px] bg-paper-raised" : "left-[3px] bg-ink"
          }`}
        />
      </span>
      <span className="meta w-6">{on ? "On" : "Off"}</span>
    </button>
  );
}
