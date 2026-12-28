"use client";

import { useDetail } from "@/components/DetailDrawer";
import { PieceImage } from "@/components/Piece";
import { percent } from "@/lib/format";
import type { Item, Mode } from "@/lib/types";

interface FacetSectionProps {
  mode: Mode;
  number: number;
  /** Live slider value from the local edits, so dragging never waits on the server. */
  weight: number;
  onWeight: (weight: number) => void;
}

const BOARD_TILES = 8;

function weightText(weight: number): string {
  if (weight === 0) return "Muted";
  if (weight < 0.9) return "Turned down";
  if (weight > 1.1) return "Turned up";
  return "As learned";
}

/** One facet of the user's taste: its pieces, how it reads, and how much it should count. */
export function FacetSection({ mode, number, weight, onWeight }: FacetSectionProps) {
  const muted = weight === 0;
  const [lead, ...rest] = mode.descriptors;
  const headline = [lead, rest[0]].filter(Boolean).map((d) => d.term);
  // The lead piece takes a 2×2 corner; eight more complete two tidy rows beside it.
  const liked = mode.liked.slice(0, 5);
  const similar = mode.similar.slice(0, BOARD_TILES - liked.length);
  const sliderId = `facet-weight-${mode.id}`;

  return (
    <section
      aria-labelledby={`facet-${mode.id}`}
      className="grid gap-x-12 gap-y-6 border-t border-ink py-8 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:py-10"
    >
      <div className="flex flex-col">
        <p className="meta flex items-center gap-2.5">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-ink font-medium text-paper">{number}</span>
          Facet {number} of your taste
        </p>
        <h3 id={`facet-${mode.id}`} className="display mt-4 text-[1.7rem] italic first-letter:uppercase sm:text-[2rem]">
          {headline.length > 0 ? headline.join(", ") : `Facet ${number}`}
        </h3>
        {rest.length > 1 && (
          <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="How this facet reads">
            {rest.slice(1).map((d) => (
              <li key={d.term} className="border border-rule px-2 py-0.5 text-[0.8125rem] text-ink-soft">
                {d.term}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6">
          <div className="flex items-baseline justify-between">
            <span className="meta">Share of what draws you</span>
            <span className="meta text-ink">{percent(mode.share)}</span>
          </div>
          <div className="mt-1.5 h-[3px] bg-ink/10">
            <div
              className="h-full origin-left bg-accent transition-transform duration-500 ease-out-soft"
              style={{ transform: `scaleX(${mode.share})` }}
            />
          </div>
        </div>

        <div className="mt-6">
          <div className="flex items-baseline justify-between">
            <label htmlFor={sliderId} className="meta">
              How much it counts
            </label>
            <span className={`meta ${muted ? "text-accent" : "text-ink"}`}>{weightText(weight)}</span>
          </div>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={weight}
            onChange={(e) => onWeight(Number(e.target.value))}
            aria-valuetext={`${weightText(weight)}, ${weight.toFixed(2)} times`}
            className="slider mt-1"
          />
          <div className="meta flex justify-between text-[0.625rem]" aria-hidden>
            <span>Mute</span>
            <button className="link" onClick={() => onWeight(1)} tabIndex={-1}>
              As learned
            </button>
            <span>Amplify</span>
          </div>
        </div>
      </div>

      <div className={`transition-opacity duration-300 ${muted ? "opacity-35" : ""}`}>
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-3">
          <BoardTile item={mode.medoid} kind="chosen" large />
          {liked.map((item) => (
            <BoardTile key={item.i} item={item} kind="chosen" />
          ))}
          {similar.map((item) => (
            <BoardTile key={item.i} item={item} kind="suggested" />
          ))}
        </ul>
        <p className="meta mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[0.625rem]">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 bg-ink" />
            You chose
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 border border-dashed border-accent" />
            We think you&rsquo;d like
          </span>
        </p>
      </div>
    </section>
  );
}

function BoardTile({ item, kind, large = false }: { item: Item; kind: "chosen" | "suggested"; large?: boolean }) {
  const showDetail = useDetail();
  const suggested = kind === "suggested";
  return (
    <li className={large ? "col-span-2 row-span-2" : ""}>
      <button
        onClick={() => showDetail({ item })}
        aria-label={`${item.title}, ${suggested ? "suggested for you" : "chosen by you"}`}
        className="group relative block h-full w-full"
      >
        <PieceImage
          item={item}
          className={`aspect-square h-full transition-[filter] duration-200 group-hover:brightness-[0.96] ${
            suggested ? "bg-plinth/45" : ""
          }`}
        />
        {suggested ? (
          <span aria-hidden className="pointer-events-none absolute inset-0 border border-dashed border-accent/70" />
        ) : (
          <span aria-hidden className="pointer-events-none absolute left-0 top-0 h-2 w-2 bg-ink" />
        )}
      </button>
    </li>
  );
}
