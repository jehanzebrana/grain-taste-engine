import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Bars, LineChart, type Series } from "./charts";

export const metadata: Metadata = { title: "Lab" };
export const dynamic = "force-static";

/* ---------- data ---------- */

interface Summary {
  n: number;
  curves: Record<string, number[]>;
  errs: Record<string, number[]>;
  likeRate: number;
  stepMs: number;
}
interface ArmResult {
  name: string;
  all: Summary;
  single: Summary;
  multi: Summary;
  byKind: Record<string, Summary>;
}
interface Experiment {
  checkpoints: number[];
  arms: ArmResult[];
  byNoise?: Record<string, ArmResult[]>;
}

function load<T>(name: string): T | null {
  const file = path.join(process.cwd(), "data", "lab", `${name}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
}

const AT = 3; // index of the 60-second checkpoint
const pct = (v: number) => `${Math.round(v * 100)}%`;
const f2 = (v: number) => v.toFixed(2);

function lines(exp: Experiment, metric: string, pick: [string, string?][], group: "all" | "multi" | "single" = "all"): Series[] {
  return pick.flatMap(([name, label], slot) => {
    const arm = exp.arms.find((a) => a.name === name);
    return arm ? [{ name: label ?? name, values: arm[group].curves[metric], errs: arm[group].errs[metric], slot }] : [];
  });
}

function bars(exp: Experiment, metric: string, highlight: string, group: "all" | "multi" = "all", rename: (s: string) => string = (s) => s) {
  return exp.arms
    .map((a) => ({ name: rename(a.name), value: a[group].curves[metric][AT], err: a[group].errs[metric][AT], highlight: a.name === highlight }))
    .sort((a, b) => b.value - a.value);
}

/* ---------- layout pieces ---------- */

function Section({ n, title, lede, children }: { n: string; title: string; lede: ReactNode; children?: ReactNode }) {
  return (
    <section className="grid gap-x-12 gap-y-6 border-t border-ink py-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div>
        <div className="meta mb-3">{n}</div>
        <h2 className="display text-[2rem] sm:text-[2.4rem]">{title}</h2>
        <div className="mt-5 space-y-4 text-[0.95rem] leading-relaxed text-ink-soft [&_strong]:font-medium [&_strong]:text-ink">{lede}</div>
      </div>
      <div className="space-y-8">{children}</div>
    </section>
  );
}

function Stage({ label, title, items }: { label: string; title: string; items: string[] }) {
  return (
    <div className="border border-rule bg-paper-raised p-5">
      <div className="meta">{label}</div>
      <div className="mt-1 font-display text-[1.25rem]">{title}</div>
      <ol className="mt-3 space-y-1.5 text-[0.8125rem] leading-snug text-ink-soft">
        {items.map((it, i) => (
          <li key={it} className="flex gap-2">
            <span className="meta w-4 shrink-0 pt-px">{i + 1}</span>
            <span>{it}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Table({ head, rows, note }: { head: string[]; rows: (string | number)[][]; note?: string }) {
  return (
    <figure className="border-t border-rule pt-4">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[0.8125rem] tabular-nums">
          <thead>
            <tr className="meta">
              {head.map((h) => <th key={h} className="py-1.5 pr-4 font-normal">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={String(r[0])} className="border-t border-rule">
                {r.map((c, i) => <td key={i} className={`py-1.5 pr-4 ${i === 0 ? "" : "text-ink-soft"}`}>{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <figcaption className="mt-2 text-[0.75rem] leading-snug text-ink-faint">{note}</figcaption>}
    </figure>
  );
}

/* ---------- page ---------- */

interface RepMetrics {
  spaces: Record<string, Record<string, number>>;
  timing: Record<string, { images_per_sec?: number; dim?: number }>;
  n: number;
}
interface OracleRow { model: string; alpha: number; d: number; ls: number; lin: number; [k: string]: number | string }
interface Latency { rows: { catalog: number; events: number; next: { p50: number; p95: number }; recs: { p50: number; p95: number }; profile?: { p50: number; p95: number } }[] }

export default function LabPage() {
  const rep = load<RepMetrics>("representation");
  const oracle = load<OracleRow[]>("oracle");
  const simRep = load<Experiment>("sim-representation");
  const model = load<Experiment>("sim-model");
  const acq = load<Experiment>("sim-acquisition");
  const inter = load<Experiment>("sim-interaction");
  const grids = load<Experiment>("sim-grids");
  const pess = load<Experiment>("sim-pessimistic");
  const duels = load<Experiment>("sim-duels");
  const div = load<Experiment>("sim-diversity");
  const noise = load<Experiment>("sim-noise");
  const latency = load<Latency>("latency");

  const or = (m: string, alpha: number, lin: number, key: string) =>
    oracle?.find((r) => r.model === m && r.alpha === alpha && r.d === 64 && r.ls === 1 && r.lin === lin)?.[key] as number | undefined;
  const simAt = (name: string) => simRep?.arms.find((a) => a.name === name)?.all.curves.p20[AT];
  const repRow = (label: string, key: string, m: string, alpha: number) => {
    const s = rep?.spaces[key];
    const o30 = or(m, alpha, 0, "meta@30");
    const o100 = or(m, alpha, 0, "meta@100");
    const sim = simAt(key);
    return [label, s ? f2(s.maker_xcat_mAP) : "n/a", s ? pct(s["period_xcat_p@10"]) : "n/a", s ? pct(s["category_purity@10"]) : "n/a", o30 ? f2(o30) : "n/a", o100 ? f2(o100) : "n/a", sim !== undefined ? f2(sim) : "n/a"];
  };

  return (
    <div className="mx-auto max-w-[1300px] px-4 pb-24 sm:px-8">
      <header className="max-w-3xl py-14 sm:py-20">
        <div className="meta mb-4">Lab · how it works and why</div>
        <h1 className="display text-[2.6rem] sm:text-[4rem]">
          What was tried, what was <em>measured</em>, what shipped
        </h1>
        <p className="mt-6 text-[1.05rem] leading-relaxed text-ink-soft">
          Grain learns a designer&rsquo;s taste from reactions to images. Nothing in the engine knows a style name, a
          period or a material: it sees one vector per image and a log of what you did. Every design decision
          below was made by running the shipped code against simulated designers and reading the result, and
          several first guesses turned out wrong. All figures on this page are rendered from the experiment output
          in the repository.
        </p>
      </header>

      <Section
        n="00 · System"
        title="Heavy work offline, a few milliseconds online"
        lede={
          <>
            <p>
              Vision models run once per image, offline. The live engine is a stateless function of{" "}
              <strong>(precomputed index, your interaction log)</strong>: the browser owns the log and sends it with every
              request, and the server rebuilds the full posterior from scratch each time. A session is at most a
              few hundred events, so that costs tens of milliseconds even on a laptop CPU. It also means there is no session
              store to lose, any reaction can be undone by deleting a line, and every request is reproducible.
            </p>
            <p>
              The same TypeScript module serves the API and runs the experiments, so what is evaluated is
              exactly what ships.
            </p>
          </>
        }
      >
        <div className="grid gap-4 md:grid-cols-3">
          <Stage label="Offline · Python" title="Index" items={["Ingest pieces and images from four open collections", "Embed with SigLIP 2, DINOv2 and CLIP (compared below)", "Project to a 64-d taste space; lay out the 2-D map", "Score every image against an open descriptor vocabulary"]} />
          <Stage label="Online · TypeScript" title="Engine" items={["Reactions become noisy linear observations of a utility function", "Gaussian-process posterior, solved in closed form", "Thompson sampling decides what to show next", "Likes are clustered into facets; results re-ranked for variety"]} />
          <Stage label="Client · React" title="Experience" items={["Moodboards, duels and swipes over one event log", "Live map of the catalog coloured by predicted taste", "Editable profile: facet weights, steering words, history", "Catalog search ranked by the profile, with reasons"]} />
        </div>
      </Section>

      <Section
        n="01 · Method"
        title="Measuring taste without circularity"
        lede={
          <>
            <p>
              There are no real designers in a prototype, so the experiments use <strong>364 simulated ones</strong>.
              The danger with simulation is building users out of the same embedding the engine uses, which
              rewards the engine for agreeing with itself. Each simulated taste here is defined in a
              representation the engine never touches:
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li><strong>Metadata tastes</strong>: a hidden rule over period, maker, origin and material text (&ldquo;gilded, 1700 to 1750&rdquo;), one to three rules per person.</li>
              <li><strong>Visual tastes</strong>: neighbourhoods around prototype pieces in DINOv2 space, a different model family.</li>
              <li><strong>Brief tastes</strong>: written briefs scored by OpenAI CLIP&rsquo;s text encoder, a third family.</li>
            </ul>
            <p>
              Simulated people are inconsistent on purpose: they accept about 88% of what fits and a small share
              of what does not. Sessions are compared at equal <strong>seconds of attention</strong>, not equal clicks,
              using assumed costs (2 s per swipe, 3.5 s per duel, 2 s + 0.8 s per tile for a moodboard). Those
              costs are assumptions; section 05 tests what happens when they are wrong.
            </p>
            <p>
              Reported: precision of the top 20 unseen recommendations (P@20), ranking quality over the whole
              catalog (AUC), and for people with several tastes, the share of their tastes present in the top
              20. Hyper-parameters were tuned on half the population and everything here is reported on the other half.
            </p>
          </>
        }
      />

      <Section
        n="02 · Representation"
        title="Which embedding carries taste?"
        lede={
          <>
            <p>
              <strong>SigLIP 2 wins on every test that is independent of the encoders.</strong> Across object types, a
              piece&rsquo;s nearest neighbours share its maker and its period far more often than with DINOv2 or
              CLIP, and a model given the same 30 or 100 labels predicts metadata-defined tastes best in SigLIP 2 space.
            </p>
            <p>
              <strong>The surprise:</strong> image embeddings are dominated by what an object is, so I expected that
              subtracting each category&rsquo;s mean (&ldquo;chair-ness&rdquo;) would let taste transfer between chairs
              and tables. On the neighbour statistics it did exactly that. But in simulated sessions it made the
              engine <em>worse</em>: object type turns out to be part of many tastes, and removing it throws signal
              away. The proxy metric and the outcome metric disagreed; I shipped what the outcome metric said.
              Removing DINOv2-predictable content from SigLIP 2 (after StyleDecoupler) was worse still.
            </p>
          </>
        }
      >
        <Table
          head={["Space", "Same maker, other category (mAP)", "Same period ±25y (P@10)", "Same category (kNN)", "AUC, 30 labels", "AUC, 100 labels", "Session P@20 at 60 s"]}
          rows={[
            repRow("SigLIP 2 (shipped)", "siglip2-raw", "siglip2", 0),
            repRow("SigLIP 2, category-centred", "siglip2-cat", "siglip2", 1),
            repRow("CLIP ViT-B/32", "clip-raw", "clip", 0),
            repRow("DINOv2-B", "dinov2-raw", "dinov2", 0),
            ["SigLIP 2 minus DINOv2 content", rep ? f2(rep.spaces["siglip2-minus-dino"].maker_xcat_mAP) : "n/a", rep ? pct(rep.spaces["siglip2-minus-dino"]["period_xcat_p@10"]) : "n/a", rep ? pct(rep.spaces["siglip2-minus-dino"]["category_purity@10"]) : "n/a", "n/a", "n/a", simAt("siglip2-minus-dino") !== undefined ? f2(simAt("siglip2-minus-dino")!) : "n/a"],
          ]}
          note="All spaces are PCA-64, unit-normalised. Neighbour statistics use museum makers and dates the engine never sees; chance for same-maker retrieval is 0.002. AUC columns: a kernel model given k random noiseless labels, metadata tastes only. Last column: full simulated sessions, metadata tastes only (the other two taste types would favour their own encoder)."
        />
      </Section>

      {model && (
        <Section
          n="03 · Model"
          title="One direction is not a taste"
          lede={
            <>
              <p>
                The classic approach is relevance feedback (Rocchio): average what was liked, subtract what was
                not, rank by similarity. A Bayesian linear model is the same idea with uncertainty. Both
                describe taste as a single direction in embedding space, and both fall over when someone likes
                two unrelated things: the average of a Shaker bench and a rococo mirror is neither.
              </p>
              <p>
                <strong>Shipped: a Gaussian process with an RBF kernel</strong>, approximated by 256 random Fourier
                features so that it is still linear algebra on a fixed feature matrix. It can hold several
                separate regions of liking at once. A like, a pass, a duel (a feature <em>difference</em>) and a
                moodboard pick are all noisy linear observations of the same function, so one closed-form
                posterior covers every interaction type.
              </p>
              <p>
                <strong>Rejected:</strong> the logistic likelihood with a Laplace approximation is the textbook-correct
                model for binary reactions. It was implemented and tested; it was not better here, and it costs
                an iterative solve. The linear-plus-RBF blend was a wash, so the simpler kernel stayed.
              </p>
            </>
          }
        >
          <LineChart
            title="Top-20 precision as the session goes on"
            subtitle="Swipe-only sessions, so only the model differs. Higher is better."
            x={model.checkpoints}
            xLabel="seconds of attention"
            series={lines(model, "p20", [["GP · RBF kernel", "GP · RBF (shipped)"], ["Rocchio (relevance feedback)", "Rocchio"], ["Bayesian linear"], ["RBF · logistic-Laplace", "RBF, logistic"]])}
            yMin={0}
          />
          <LineChart
            title="People with several tastes: share of their tastes found"
            subtitle="Fraction of a person's 2 to 3 tastes represented in their top 20."
            x={model.checkpoints}
            xLabel="seconds of attention"
            series={lines(model, "modeRecall", [["GP · RBF kernel", "GP · RBF (shipped)"], ["Rocchio (relevance feedback)", "Rocchio"], ["Bayesian linear"]], "multi")}
            yMin={0}
          />
        </Section>
      )}

      {acq && (
        <Section
          n="04 · Selection"
          title="What to show next"
          lede={
            <>
              <p>
                Showing only the current best guesses (greedy) is the most pleasant session, with the most likes
                per card, and the worst teacher: it never finds a second taste. Pure uncertainty sampling
                teaches well and feels like a quiz about furniture you dislike.
              </p>
              <p>
                <strong>Shipped: Thompson sampling.</strong> Each card is the favourite of one plausible version of your
                taste, drawn from the posterior by pathwise (Matheron) conditioning. It explores exactly as much
                as the model is unsure, needs no tuning constant, and here it both learned best and was the
                cheapest informed rule to compute. UCB and information-gain (BALD) rules were close in accuracy
                and two to three times slower.
              </p>
            </>
          }
        >
          <Bars
            title="Top-20 precision after 60 s, by selection rule"
            subtitle="Swipe-only sessions. ± is one standard error over simulated designers."
            rows={bars(acq, "p20", "swipe · ts", "all", (s) => s.replace("swipe · ", "").replace("ts", "Thompson sampling").replace("ucb", "UCB").replace("bald", "information gain (BALD)"))}
          />
          <Table
            head={["Rule", "Likes per card shown", "Catalog AUC", "ms per step"]}
            rows={acq.arms.map((a) => [a.name.replace("swipe · ", ""), pct(a.all.likeRate), f2(a.all.curves.auc[AT]), a.all.stepMs.toFixed(1)])}
            note="The tension in one table: greedy is liked most and ranks the catalog worst."
          />
        </Section>
      )}

      {inter && (
        <Section
          n="05 · Interaction"
          title="Moodboards teach fastest. Duels teach slowest."
          lede={
            <>
              <p>
                I expected a three-act flow (moodboard, then pairwise duels to sharpen, then swipes) to win, and
                built it first. The simulations disagreed. Per second of attention, <strong>picking from a board of
                twelve</strong> was the most efficient interaction at every checkpoint, and <strong>duels were the
                least</strong>: a duel costs more than a swipe and returns one relative bit, usually between two
                pieces the person does not care for.
              </p>
              <p>
                That ranking leans on my assumed costs, so I re-ran it under a pessimistic view of moodboards:
                1.3 s per tile instead of 0.8 s, and a quarter of tiles simply overlooked. Moodboards then{" "}
                <strong>tie</strong> with swipes instead of beating them. Duels lose either way.
              </p>
              <p>
                <strong>Shipped:</strong> four moodboards (the first spread across the whole catalog, the next three half
                confident guesses and half Thompson-sampled exploration), then single-card swipes, where details
                are legible and the result does not depend on the cost assumption. Duels remain one tap away for
                people who like them. Every reaction is logged with its real duration, so the first week of real
                usage replaces the assumed costs with measured ones.
              </p>
            </>
          }
        >
          <LineChart
            title="Top-20 precision by interaction type"
            subtitle="Same model throughout; only the kind of question changes."
            x={inter.checkpoints}
            xLabel="seconds of attention"
            series={lines(inter, "p20", [["moodboard only", "Moodboards"], ["swipe only", "Swipes"], ["moodboard ×2 → swipe", "2 boards → swipes"], ["moodboard ×2 → duel ×6 → swipe", "Boards → duels → swipes"], ["duel only", "Duels"]])}
            yMin={0}
          />
          {pess && (
            <Bars
              title="The same comparison if moodboards are slower and tiles get missed"
              subtitle="P@20 after 60 s with 1.3 s per tile and 25% of tiles overlooked."
              rows={bars(pess, "p20", "moodboard only")}
            />
          )}
          {grids && (
            <Table
              head={["How later boards are composed", "P@20 at 60 s", "Catalog AUC", "Tastes found", "Likes per tile"]}
              rows={grids.arms.map((a) => [
                a.name.replace("moodboards · ", "").replace("ts-batch", "Thompson draws only").replace("dpp", "confident guesses, DPP-spread").replace("mixed", "half and half").replace("random", "random tiles"),
                f2(a.all.curves.p20[AT]), f2(a.all.curves.auc[AT]), pct(a.multi.curves.modeRecall[AT]), pct(a.all.likeRate),
              ])}
              note="Random boards rank the whole catalog as well as adaptive ones: the gain from moodboards is throughput. Adaptive boards matter for the top of the ranking and for how often a board contains something you like, which is what keeps a person going."
            />
          )}
          {duels && (
            <Bars
              title="If you do choose duels: which pair to show"
              subtitle="Duel-only sessions, P@20 after 60 s. Shipped rule: current champion vs. the challenger we are least sure it beats."
              rows={bars(duels, "p20", "duel · champion", "all", (s) => s.replace("duel · ", "").replace("dts", "double Thompson sampling").replace("eubo", "expected utility of best option").replace("bald", "information gain").replace("champion", "champion vs. uncertain challenger"))}
            />
          )}
        </Section>
      )}

      {div && (
        <Section
          n="06 · Many tastes"
          title="Contradictions are the point"
          lede={
            <>
              <p>
                Designers hold several aesthetics at once. The kernel model keeps them apart in the scores; the
                profile makes them visible. Following Pinterest&rsquo;s PinnerSage, positive reactions are clustered
                and each cluster is represented by a <strong>medoid</strong>, a real piece, never an average. The
                number of facets is not fixed: clustering stops at a distance threshold, with a cap of four,
                because a two-minute session cannot support more.
              </p>
              <p>
                Because the posterior mean is a sum of one term per reaction, every facet owns an exact slice of
                every score. That is what the weight sliders on the profile scale, and why a recommendation can
                say which of your choices it came from.
              </p>
              <p>
                Recommendations are re-ranked for variety. Maximal marginal relevance and a determinantal point
                process were compared at matched strength; they were close, and MMR is simpler to reason about
                and to expose as one slider.
              </p>
              <p>
                <strong>A caveat the table makes plain:</strong> the facet count is a reading aid, not an estimator.
                People with a single taste still come out with about 1.6 facets after a minute, because one taste
                often spans object types that sit far apart in the embedding. Grouping facets in the
                category-centred space (the idea rejected in section 02) narrowed that gap only slightly, so it
                was not worth a second embedding matrix.
              </p>
            </>
          }
        >
          <Table
            head={["Variant (shipped policy otherwise)", "P@20, as shown", "Tastes found (multi)", "List diversity", "Facets found: 1-taste people", "2 to 3-taste people"]}
            rows={div.arms.map((a) => [a.name, f2(a.all.curves.p20div[AT]), pct(a.multi.curves.modeRecall[AT]), f2(a.all.curves.ild20[AT]), a.single.curves.modesFound[AT].toFixed(1), a.multi.curves.modesFound[AT].toFixed(1)])}
            note="After 60 s. A good facet threshold reports about one facet for single-taste people and two to three for the others."
          />
        </Section>
      )}

      {noise?.byNoise && (
        <Section
          n="07 · Robustness"
          title="Inconsistent people"
          lede={
            <p>
              Real reactions are noisy: mood, fatigue, a photograph that flatters. The same comparison at three
              levels of inconsistency, from nearly deterministic to a person who accepts a fair share of what
              they do not like and passes on a fair share of what they do. The ordering of methods holds, and
              the gap narrows as the signal itself disappears.
            </p>
          }
        >
          <Table
            head={["Choice noise", ...noise.byNoise[Object.keys(noise.byNoise)[0]].map((a) => `${a.name} · P@20`)]}
            rows={Object.entries(noise.byNoise).map(([k, arms]) => [k.replace("T=", "temperature "), ...arms.map((a) => f2(a.all.curves.p20[AT]))])}
            note="P@20 after 60 s. Temperature 0.5 is the default used everywhere else on this page."
          />
        </Section>
      )}

      {latency && (
        <Section
          n="08 · Latency"
          title="Fast enough to disappear"
          lede={
            <>
              <p>
                Measured on a 2019 laptop CPU (single thread, no GPU, no index structure: every item is scored
                by brute force). At this catalog size nothing needs a vector database: the whole index is
                under 3 MB and a request is a handful of matrix-vector products.
              </p>
              <p>
                Cost grows linearly with catalog size, so brute force is comfortable into the hundreds of
                thousands. Beyond that, the plan is retrieval then re-rank: one approximate-nearest-neighbour
                query per facet medoid and per Thompson draw (pgvector HNSW with <code>halfvec</code> if the
                catalog lives in Postgres; Qdrant if filters are heavy), then the exact model on a few thousand
                candidates. The engine already scores Thompson draws on a candidate slice for this reason.
              </p>
            </>
          }
        >
          <Table
            head={["Catalog", "Events in log", "Next question p50 / p95", "Recommendations p50 / p95", "Profile p50 / p95"]}
            rows={latency.rows.map((r) => [r.catalog.toLocaleString("en-US"), r.events, `${r.next.p50} / ${r.next.p95} ms`, `${r.recs.p50} / ${r.recs.p95} ms`, r.profile ? `${r.profile.p50} / ${r.profile.p95} ms` : "n/a"])}
            note="Engine time only, excluding network. Larger catalogs are the real embeddings tiled with small perturbations."
          />
        </Section>
      )}

      <Section
        n="09 · Limits"
        title="What this does not show"
        lede={
          <>
            <p>
              <strong>Simulated designers are not designers.</strong> The simulations rank approaches against each other
              under stated assumptions; they do not prove a person will feel understood. The product measures
              that directly instead: before each reaction the engine commits to a prediction, and the share it
              called correctly is shown in the session and logged. That number, on real people, is the metric
              I would watch first.
            </p>
            <p>
              <strong>The catalog is a stand-in.</strong> Open museum collections and a retail dataset are two visual
              worlds with a gap between them (in embedding space they barely touch), and 20th-century design is
              thin because it is not in the public domain. A gallery catalog would be denser exactly where this
              one is sparse.
            </p>
            <p>
              <strong>No population prior.</strong> Every session starts from zero. With real usage, the cheapest large
              win is an empirical-Bayes prior over the weights learned from everyone else&rsquo;s sessions: the
              event log is already the training set.
            </p>
            <p>
              <strong>Descriptors are a reading aid, not the model.</strong> The words on the profile come from
              image-text similarity against an open vocabulary and are used only to describe and to steer. They
              are sometimes wrong in the way a caption can be wrong.
            </p>
          </>
        }
      />
    </div>
  );
}
