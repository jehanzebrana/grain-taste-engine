"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { PieceImage } from "@/components/Piece";
import { MapLegend, TasteMap } from "@/components/TasteMap";
import { track } from "@/lib/analytics";
import { api } from "@/lib/api";
import { decodeScores, percent, reactionsByItem } from "@/lib/format";
import { useCatalog, useDebounced, useLatest } from "@/lib/hooks";
import { taste, useHydrated, useTaste } from "@/lib/store";
import { EraChart } from "./EraChart";
import { FacetSection } from "./FacetSection";
import { HistoryList } from "./HistoryList";
import { SteerPanel } from "./SteerPanel";

const REFETCH_DEBOUNCE_MS = 220;

export function Profile() {
  const { events, edits } = useTaste();
  const hydrated = useHydrated();
  const catalog = useCatalog();
  const showDetail = useDetail();

  const query = useDebounced(
    useMemo(() => ({ events, edits }), [events, edits]),
    REFETCH_DEBOUNCE_MS,
  );
  const { data: profile, status, retry } = useLatest(query.events.length > 0 ? query : null, api.profile);

  const scores = useMemo(() => (profile ? decodeScores(profile.scores) : null), [profile]);
  const reactions = useMemo(() => reactionsByItem(events), [events]);
  const centres = useMemo(
    () => profile?.modes.map((m, k) => ({ x: m.x, y: m.y, label: String(k + 1) })),
    [profile],
  );

  const setWeight = (id: string, weight: number) =>
    taste.setEdits((e) => ({ ...e, modeWeights: { ...e.modeWeights, [id]: weight } }));
  const setSteer = (update: (steer: Record<string, number>) => Record<string, number>) => {
    taste.setEdits((e) => ({ ...e, steer: update(e.steer ?? {}) }));
    track("steer");
  };

  if (!hydrated) return <Loading />;
  if (events.length === 0) {
    return (
      <Empty title="Nothing to read yet.">
        Your profile is built from your reactions to real pieces. Spend a couple of minutes in Discover and come back.
      </Empty>
    );
  }
  if (!profile) {
    return status === "error" ? (
      <Empty title="We couldn&rsquo;t load your profile." action={{ label: "Try again", onClick: retry }}>
        Your reactions are safe on this device.
      </Empty>
    ) : (
      <Loading />
    );
  }

  const { progress } = profile;
  return (
    <div className="mx-auto max-w-[1280px] px-4 pb-24 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-6 py-10 lg:py-16">
        <div>
          <p className="meta flex items-center gap-3">
            <span>
              From {progress.n} {progress.n === 1 ? "reaction" : "reactions"} · {percent(progress.confidence)} settled
            </span>
            <span
              aria-live="polite"
              className={`text-accent transition-opacity ${status === "loading" ? "animate-breathe" : "opacity-0"}`}
            >
              Updating
            </span>
          </p>
          <h1 className="display mt-4 max-w-[14ch] text-[clamp(2.5rem,6vw,4.75rem)]">
            Your taste, as we <em>understand</em> it
          </h1>
        </div>
        <Link href="/explore" className="btn btn-primary">
          Browse the catalog through it
        </Link>
      </header>

      {profile.modes.length === 0 ? (
        <p className="border-t border-ink py-10 text-lg text-ink-soft">
          No clear pull yet. So far you have mostly passed, so there is little to describe.{" "}
          <Link href="/discover" className="link text-ink">
            React to a few more pieces
          </Link>
          .
        </p>
      ) : (
        profile.modes.map((mode, k) => (
          <FacetSection
            key={mode.id}
            mode={mode}
            number={k + 1}
            weight={edits.modeWeights?.[mode.id] ?? 1}
            onWeight={(w) => setWeight(mode.id, w)}
          />
        ))
      )}

      <div className="grid gap-x-16 border-t border-ink lg:grid-cols-2">
        <Block title="What you pass on" id="avoid">
          {profile.avoid.items.length === 0 ? (
            <p className="text-ink-soft">Nothing consistent so far.</p>
          ) : (
            <>
              {profile.avoid.descriptors.length > 0 && (
                <p className="mb-4 font-display text-lg italic text-ink-soft">
                  {profile.avoid.descriptors.map((d) => d.term).join(", ")}
                </p>
              )}
              <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-6">
                {profile.avoid.items.map((item) => (
                  <li key={item.i}>
                    <button
                      onClick={() => showDetail({ item })}
                      aria-label={`${item.title}, passed`}
                      className="block w-full opacity-60 grayscale transition hover:opacity-100 hover:grayscale-0"
                    >
                      <PieceImage item={item} className="aspect-square" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Block>
        <Block title="Where you sit in time" id="eras">
          <EraChart eras={profile.eras} />
        </Block>
      </div>

      <Block title="Steer it" id="steer" rule>
        <SteerPanel vocabulary={profile.vocabulary} steer={edits.steer ?? {}} onSteer={setSteer} />
      </Block>

      <Block title="The whole catalog, as you see it" id="map" rule>
        {catalog && (
          <>
            <TasteMap
              items={catalog.items}
              scores={scores}
              reactions={reactions}
              centres={centres}
              variant="large"
              onPick={(item) => showDetail({ item })}
              className="border border-rule bg-paper-raised/60"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <MapLegend />
              <p className="meta">Numbers mark the centre of each facet</p>
            </div>
          </>
        )}
      </Block>

      <Block title="Everything you told us" id="history" rule>
        <HistoryList events={events} items={catalog?.items ?? []} onRemove={taste.removeEvent} />
      </Block>

      <div className="flex flex-wrap items-center justify-between gap-6 border-t border-ink pt-10">
        <p className="display max-w-[22ch] text-3xl sm:text-4xl">Now see what it finds.</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/discover" className="btn btn-quiet">
            Keep refining
          </Link>
          <Link href="/explore" className="btn btn-accent">
            Explore the catalog
          </Link>
        </div>
      </div>
    </div>
  );
}

function Block({ title, id, rule = false, children }: { title: string; id: string; rule?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={`block-${id}`} className={`py-9 lg:py-12 ${rule ? "border-t border-ink" : ""}`}>
      <h2 id={`block-${id}`} className="display mb-6 text-2xl sm:text-[1.75rem]">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Loading() {
  return (
    <div className="grid min-h-[60dvh] place-items-center">
      <p className="meta animate-breathe">Reading your reactions</p>
    </div>
  );
}

interface EmptyProps {
  title: string;
  action?: { label: string; onClick: () => void };
  children: ReactNode;
}

function Empty({ title, action, children }: EmptyProps) {
  return (
    <div className="mx-auto grid min-h-[70dvh] max-w-xl place-content-center px-4 text-center">
      <h1 className="display text-4xl">{title}</h1>
      <p className="mt-4 text-ink-soft">{children}</p>
      <div className="mt-7 flex justify-center">
        {action ? (
          <button onClick={action.onClick} className="btn btn-primary">
            {action.label}
          </button>
        ) : (
          <Link href="/discover" className="btn btn-primary">
            Begin
          </Link>
        )}
      </div>
    </div>
  );
}
