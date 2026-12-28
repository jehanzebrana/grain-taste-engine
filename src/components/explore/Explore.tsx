"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDetail } from "@/components/DetailDrawer";
import { track } from "@/lib/analytics";
import { api } from "@/lib/api";
import { useCatalog, useDebounced, useLatest } from "@/lib/hooks";
import { taste, useHydrated, useTaste } from "@/lib/store";
import { toast } from "@/lib/toast";
import type { Item, Rec, RecsRequest } from "@/lib/types";
import { Filters, PersonalisedToggle, YEAR_SCALE } from "./Filters";
import type { ExploreSettings } from "./Filters";
import { RecGrid } from "./RecGrid";

const PAGE_SIZE = 60;
const REFETCH_DEBOUNCE_MS = 260;

const DEFAULTS: ExploreSettings = {
  category: null,
  years: YEAR_SCALE,
  mode: null,
  diversity: 0.3,
  personalised: true,
};

export function Explore() {
  const { events, edits } = useTaste();
  const hydrated = useHydrated();
  const catalog = useCatalog();
  const showDetail = useDetail();
  const [settings, setSettings] = useState(DEFAULTS);
  const [liked, setLiked] = useState<ReadonlySet<number>>(new Set());
  const hasProfile = events.length > 0;
  const personalised = settings.personalised && hasProfile;

  const request = useDebounced(
    useMemo<RecsRequest>(() => {
      const [from, to] = settings.years;
      return {
        events,
        edits,
        k: PAGE_SIZE,
        diversity: settings.diversity,
        personalised,
        filters: {
          category: settings.category ?? undefined,
          mode: (personalised && settings.mode) || undefined,
          yearMin: from > YEAR_SCALE[0] ? from : undefined,
          yearMax: to < YEAR_SCALE[1] ? to : undefined,
        },
      };
    }, [events, edits, settings, personalised]),
    REFETCH_DEBOUNCE_MS,
  );
  const { data, status, retry } = useLatest(
    // Wait until the debounced request has caught up with the saved session.
    hydrated && request.events === events ? request : null,
    api.recs,
  );

  // The facet picker and the numbered marks on tiles come from the profile.
  const profileQuery = useDebounced(
    useMemo(() => ({ events, edits }), [events, edits]),
    REFETCH_DEBOUNCE_MS,
  );
  const { data: profile } = useLatest(profileQuery.events.length > 0 ? profileQuery : null, api.profile);
  const modes = useMemo(() => (hasProfile ? (profile?.modes ?? []) : []), [profile, hasProfile]);
  const facetNumbers = useMemo(() => new Map(modes.map((m, k) => [m.id, k + 1])), [modes]);

  useEffect(() => {
    if (status === "error") toast("Couldn’t refresh the catalog. Showing the last results.");
  }, [status]);

  const resolve = useCallback((index: number): Item | undefined => catalog?.items[index], [catalog]);

  const patch = (change: Partial<ExploreSettings>) => {
    setSettings((s) => ({ ...s, ...change }));
    track("explore_settings", change);
  };

  const react = (rec: Rec, v: 1 | -1) => {
    taste.answer({ t: "swipe", item: rec.i, v });
    track("explore_react", { id: rec.id, v });
    if (v === 1) setLiked((prev) => new Set(prev).add(rec.i));
    toast(v === 1 ? "Noted. More like that." : "Noted. Less like that.");
  };

  const open = (rec: Rec) =>
    showDetail({ item: rec, because: rec.because.map(resolve).filter((it): it is Item => Boolean(it)) });

  const recs = data?.items ?? [];
  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-24 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 py-10 lg:py-14">
        <div>
          <p className="meta">
            {data ? `${recs.length} of ${data.total.toLocaleString("en")} pieces` : "\u00a0"}
            {data && personalised && ` · spread ${data.ild.toFixed(2)}`}
            <span aria-live="polite" className={`ml-3 text-accent ${status === "loading" && data ? "animate-breathe" : "opacity-0"}`}>
              Reordering
            </span>
          </p>
          <h1 className="display mt-4 text-[clamp(2.25rem,5vw,4rem)]">
            The catalog, {personalised ? <>through <em>your</em> eyes</> : "as it comes"}
          </h1>
        </div>
        {hasProfile ? (
          <PersonalisedToggle on={settings.personalised} onChange={(on) => patch({ personalised: on })} />
        ) : (
          hydrated && (
            <p className="max-w-[22rem] text-sm text-ink-soft">
              This is the plain ordering.{" "}
              <Link href="/discover" className="link text-ink">
                Tell us what you like
              </Link>{" "}
              and it will rearrange itself around you.
            </p>
          )
        )}
      </header>

      <Filters settings={settings} onChange={patch} categories={catalog?.categories ?? []} modes={modes} />

      <div className="pt-8">
        {!data && status !== "error" && <p className="meta animate-breathe py-24 text-center">Hanging the room</p>}
        {!data && status === "error" && (
          <div className="py-24 text-center">
            <p className="display text-2xl">We couldn&rsquo;t reach the catalog.</p>
            <button onClick={retry} className="btn btn-primary mt-5">
              Try again
            </button>
          </div>
        )}
        {data && recs.length === 0 && (
          <div className="py-24 text-center">
            <p className="display text-2xl">Nothing fits those filters.</p>
            <button onClick={() => setSettings((s) => ({ ...DEFAULTS, personalised: s.personalised }))} className="btn btn-quiet mt-5">
              Clear filters
            </button>
          </div>
        )}
        <RecGrid recs={recs} resolve={resolve} facetNumbers={facetNumbers} liked={liked} onOpen={open} onReact={react} />
      </div>
    </div>
  );
}
