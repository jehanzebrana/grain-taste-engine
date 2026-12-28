import { percent } from "@/lib/format";
import type { Progress } from "@/lib/types";

const STAGES: { key: Progress["stage"]; label: string }[] = [
  { key: "explore", label: "Explore" },
  { key: "contrast", label: "Narrow" },
  { key: "refine", label: "Refine" },
  { key: "ready", label: "Ready" },
];

const RECENT_WINDOW = 10;
const MIN_FOR_ACCURACY = 5;

export const stageLabel = (stage: Progress["stage"]) => STAGES.find((s) => s.key === stage)?.label ?? "";

/** Where the session stands: what the engine is doing, how far along, how sure. */
export function ProgressPanel({ progress }: { progress: Progress | null }) {
  const at = progress ? STAGES.findIndex((s) => s.key === progress.stage) : 0;
  const confidence = progress?.confidence ?? 0;
  const preq = progress?.prequential;
  const span = preq ? Math.min(RECENT_WINDOW, preq.n) : 0;

  return (
    <div className="flex flex-col gap-5">
      <p className="min-h-[3.4em] font-display text-[1.05rem] italic leading-snug">
        {progress?.note ?? "Show us what you like and a picture will start to form here."}
      </p>

      <ol className="grid grid-cols-4" aria-label="Stage">
        {STAGES.map((stage, k) => (
          <li
            key={stage.key}
            aria-current={k === at ? "step" : undefined}
            className={`meta relative border-t pt-2 transition-colors ${
              k <= at ? "border-ink text-ink" : "border-rule"
            }`}
          >
            <span
              aria-hidden
              className={`absolute -top-[3px] left-0 h-[5px] w-[5px] rounded-full transition-colors ${
                k === at ? "bg-accent" : k < at ? "bg-ink" : "bg-ink-faint"
              }`}
            />
            {stage.label}
          </li>
        ))}
      </ol>

      <div>
        <div className="flex items-baseline justify-between">
          <span className="meta" id="confidence-label">
            Confidence
          </span>
          <span className="meta text-ink">{percent(confidence)}</span>
        </div>
        <div
          role="meter"
          aria-labelledby="confidence-label"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(confidence * 100)}
          className="mt-1.5 h-[3px] bg-ink/10"
        >
          <div
            className="h-full origin-left bg-ink transition-transform duration-700 ease-out-soft"
            style={{ transform: `scaleX(${confidence})` }}
          />
        </div>
        {preq && preq.n >= MIN_FOR_ACCURACY && preq.recent !== null && (
          <p className="mt-3 text-[0.8125rem] leading-snug text-ink-soft">
            Grain called {Math.round(preq.recent * span)} of your last {span} reactions before you made them.
          </p>
        )}
      </div>
    </div>
  );
}
