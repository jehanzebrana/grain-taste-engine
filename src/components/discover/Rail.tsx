"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { ChevronIcon, UndoIcon } from "@/components/icons";
import { MapLegend, TasteMap } from "@/components/TasteMap";
import { percent, reactionsByItem } from "@/lib/format";
import type { Item, Progress, TasteEvent } from "@/lib/types";
import { ProgressPanel, stageLabel } from "./ProgressPanel";

interface RailProps {
  items: Item[] | null;
  scores: Uint8Array | null;
  events: TasteEvent[];
  progress: Progress | null;
  onUndo: () => void;
  onReset: () => void;
}

/**
 * The quiet companion to the stage: live map, progress, undo and the way out to
 * the profile. A side column on desktop, a pull-up sheet on phones.
 */
export function Rail({ items, scores, events, progress, onUndo, onReset }: RailProps) {
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const showDetail = useDetail();
  const reactions = useMemo(() => reactionsByItem(events), [events]);
  const ready = progress?.stage === "ready";
  const canUndo = events.length > 0;

  return (
    <aside
      aria-label="Your progress"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-rule bg-paper-raised lg:sticky lg:top-14 lg:z-0 lg:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto lg:border-l lg:border-t-0 lg:bg-transparent"
    >
      {/* Phone summary bar */}
      <div className="flex h-14 items-center gap-1 px-2 lg:hidden">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="rail-body"
          className="flex h-full min-w-0 flex-1 items-center gap-3 px-2 text-left"
        >
          <span className={`transition-transform ${open ? "rotate-180" : ""}`}>
            <ChevronIcon size={16} />
          </span>
          <span className="meta truncate text-ink">
            {progress ? `${stageLabel(progress.stage)} · ${percent(progress.confidence)} sure` : "Taste map"}
          </span>
        </button>
        <button onClick={onUndo} disabled={!canUndo} aria-label="Undo last reaction" className="p-3 disabled:opacity-30">
          <UndoIcon />
        </button>
        <Link href="/profile" className={`btn min-h-9 px-3 text-[0.8125rem] ${ready ? "btn-accent" : "btn-quiet"}`}>
          Profile
        </Link>
      </div>

      <div
        id="rail-body"
        className={`${open ? "flex" : "hidden"} max-h-[72dvh] flex-col gap-6 overflow-y-auto border-t border-rule px-5 pb-8 pt-5 lg:flex lg:max-h-none lg:border-t-0 lg:px-6 lg:py-7`}
      >
        <section aria-labelledby="rail-map-title">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 id="rail-map-title" className="meta text-ink">
              Your taste, forming
            </h2>
            <span className="meta">{items ? `${items.length.toLocaleString("en")} pieces` : ""}</span>
          </div>
          {items ? (
            <TasteMap
              items={items}
              scores={scores}
              reactions={reactions}
              onPick={(item) => showDetail({ item })}
              className="border border-rule bg-paper-raised lg:bg-paper-raised/60"
            />
          ) : (
            <div className="aspect-square animate-breathe border border-rule" />
          )}
          <MapLegend className="mt-2.5 text-[0.625rem]" />
        </section>

        <ProgressPanel progress={progress} />

        <div className="mt-auto flex flex-col gap-3 pt-2">
          <Link href="/profile" className={`btn w-full ${ready ? "btn-accent" : "btn-quiet"}`}>
            See my taste profile
          </Link>
          <div className="flex items-center justify-between">
            <button
              onClick={onUndo}
              disabled={!canUndo}
              className="meta flex items-center gap-2 py-2 text-ink disabled:opacity-30"
            >
              <UndoIcon size={15} />
              Undo
              <span className="kbd hidden lg:inline-grid" aria-hidden>
                Z
              </span>
            </button>
            {confirmReset ? (
              <span className="meta flex items-center gap-3">
                Erase everything?
                <button
                  className="link text-accent"
                  onClick={() => {
                    onReset();
                    setConfirmReset(false);
                  }}
                >
                  Yes
                </button>
                <button className="link text-ink" onClick={() => setConfirmReset(false)}>
                  No
                </button>
              </span>
            ) : (
              <button onClick={() => setConfirmReset(true)} disabled={!canUndo} className="link meta py-2 disabled:opacity-30">
                Start over
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
