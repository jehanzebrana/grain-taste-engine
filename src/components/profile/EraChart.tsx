import { percent } from "@/lib/format";
import type { Profile } from "@/lib/types";

/**
 * Era lean as paired bars per period: the share of pieces predicted to appeal
 * to the user against that period's share of the whole catalog.
 */
export function EraChart({ eras }: { eras: Profile["eras"] }) {
  const max = Math.max(0.01, ...eras.flatMap((e) => [e.you, e.catalog]));
  return (
    <figure>
      <figcaption className="meta mb-4 flex gap-5">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-[6px] w-4 rounded-r-sm bg-accent" />
          You
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-[6px] w-4 rounded-r-sm bg-ink/25" />
          Whole catalog
        </span>
      </figcaption>
      <ul className="flex flex-col gap-3.5">
        {eras.map((era) => {
          const lean = era.you - era.catalog;
          return (
            <li
              key={era.label}
              title={`${era.label}: ${percent(era.you)} of your predicted likes, ${percent(era.catalog)} of the catalog`}
              className="group grid grid-cols-[5.75rem_minmax(0,1fr)_3rem] items-center gap-3"
            >
              <span className="meta">{era.label}</span>
              <span className="flex flex-col gap-[2px] border-l border-ink/40 py-0.5" aria-hidden>
                <span
                  className="h-[6px] rounded-r-sm bg-accent transition-[width] duration-500 ease-out-soft"
                  style={{ width: `${(era.you / max) * 100}%` }}
                />
                <span
                  className="h-[6px] rounded-r-sm bg-ink/25 transition-[width] duration-500 ease-out-soft group-hover:bg-ink/40"
                  style={{ width: `${(era.catalog / max) * 100}%` }}
                />
              </span>
              <span className="meta text-right text-ink" aria-hidden>
                {percent(era.you)}
              </span>
              <span className="sr-only">
                {percent(era.you)} of your predicted likes against {percent(era.catalog)} of the catalog,{" "}
                {Math.abs(lean) < 0.02 ? "about even" : lean > 0 ? "you lean towards this period" : "you lean away"}.
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
