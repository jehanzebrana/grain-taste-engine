"use client";

import { useState } from "react";
import { CrossIcon } from "@/components/icons";
import { PieceImage } from "@/components/Piece";
import type { Item, TasteEvent } from "@/lib/types";

interface HistoryListProps {
  events: TasteEvent[];
  items: Item[];
  onRemove: (index: number) => void;
}

const COLLAPSED = 8;

/** The pieces an event involves (most telling first) and a plain-language account of it. */
function describe(event: TasteEvent, items: Item[]): { pieces: Item[]; text: string } {
  const at = (i: number) => items[i];
  const name = (i: number) => at(i)?.title ?? "a piece";
  switch (event.t) {
    case "swipe":
      return {
        pieces: [at(event.item)],
        text: `${event.v === 2 ? "Loved" : event.v === 1 ? "Liked" : "Passed on"} ${name(event.item)}`,
      };
    case "duel":
      return { pieces: [at(event.win), at(event.lose)], text: `Chose ${name(event.win)} over ${name(event.lose)}` };
    case "duel_skip":
      return { pieces: [at(event.a), at(event.b)], text: `Couldn't choose between ${name(event.a)} and ${name(event.b)}` };
    case "grid":
      return {
        pieces: event.picked.map(at),
        text:
          event.picked.length === 0
            ? `Moodboard: none of ${event.shown.length} pieces`
            : `Moodboard: picked ${event.picked.length} of ${event.shown.length}`,
      };
  }
}

/** Every reaction, newest first. Removing one drops it from the log and the profile recomputes. */
export function HistoryList({ events, items, onRemove }: HistoryListProps) {
  const [expanded, setExpanded] = useState(false);
  const rows = events.map((event, index) => ({ event, index })).reverse();
  const visible = expanded ? rows : rows.slice(0, COLLAPSED);

  return (
    <div>
      <ol className="border-t border-rule">
        {visible.map(({ event, index }) => {
          const { pieces, text } = describe(event, items);
          return (
            <li key={`${index}:${event.t}`} className="flex items-center gap-4 border-b border-rule py-2.5">
              <span className="meta w-7 shrink-0 tabular-nums">{String(index + 1).padStart(2, "0")}</span>
              <span className="flex w-[7.5rem] shrink-0 gap-1">
                {pieces
                  .filter(Boolean)
                  .slice(0, 3)
                  .map((piece) => (
                    <PieceImage key={piece.i} item={piece} className="h-9 w-9" />
                  ))}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{text}</span>
              <button
                onClick={() => onRemove(index)}
                aria-label={`Remove reaction ${index + 1}: ${text}`}
                title="Remove this reaction"
                className="p-2 text-ink-soft transition-colors hover:text-accent"
              >
                <CrossIcon size={15} />
              </button>
            </li>
          );
        })}
      </ol>
      {rows.length > COLLAPSED && (
        <button onClick={() => setExpanded((v) => !v)} className="link meta mt-4">
          {expanded ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
