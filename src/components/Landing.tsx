"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useCatalog } from "@/lib/hooks";
import { countReactions, taste, useTaste } from "@/lib/store";
import { Mosaic } from "./Mosaic";

const STEPS = [
  { n: "01", title: "React", body: "Pick from a board, choose between two, or flick through a deck. A couple of minutes is plenty." },
  { n: "02", title: "See", body: "Your taste laid out as a handful of facets you can turn up, mute or steer in plain words." },
  { n: "03", title: "Browse", body: "The whole catalog reordered around your eye, with the reason each piece is there." },
];

export function Landing() {
  const { events } = useTaste();
  const catalog = useCatalog();
  const reactions = countReactions(events);
  const returning = reactions > 0;

  return (
    <div className="mx-auto max-w-[1600px]">
      <section className="grid min-h-[calc(100dvh-3.5rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="flex flex-col justify-center px-4 py-14 sm:px-8 lg:py-20 lg:pr-12">
          <p className="meta">For interior designers</p>
          <h1 className="display mt-5 text-[clamp(2.9rem,7.2vw,6.4rem)]">
            You know it
            <br />
            when you <em className="text-accent">see</em> it.
          </h1>
          <p className="mt-7 max-w-[34rem] text-lg leading-relaxed text-ink-soft">
            Taste is hard to put into words and easy to recognise. So Grain skips the questionnaire: react to real
            pieces, and watch your eye take shape as something you can read, adjust and search with.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Link href="/discover" className="btn btn-primary min-h-12 px-8 text-base">
              {returning ? "Continue" : "Begin"}
            </Link>
            <Link href="/lab" className="link text-sm">
              See how it works
            </Link>
          </div>
          {returning && (
            <p className="meta mt-5">
              {reactions} {reactions === 1 ? "reaction" : "reactions"} saved on this device ·{" "}
              <Link href="/profile" className="link text-ink">
                View profile
              </Link>{" "}
              ·{" "}
              <button onClick={taste.reset} className="link text-ink">
                Start fresh
              </button>
            </p>
          )}
        </div>

        <div className="relative h-[70dvh] px-4 sm:px-8 lg:h-[calc(100dvh-3.5rem)] lg:pl-0">
          {catalog && catalog.items.length > 0 && (
            <motion.div className="h-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2 }}>
              <Mosaic items={catalog.items} />
            </motion.div>
          )}
        </div>
      </section>

      <section aria-label="How it goes" className="border-t border-rule px-4 py-14 sm:px-8 lg:py-20">
        <ol className="grid gap-10 md:grid-cols-3 md:gap-12">
          {STEPS.map((step) => (
            <li key={step.n} className="border-t border-ink pt-4">
              <p className="meta">{step.n}</p>
              <h2 className="display mt-3 text-3xl">{step.title}</h2>
              <p className="mt-3 max-w-[26rem] leading-relaxed text-ink-soft">{step.body}</p>
            </li>
          ))}
        </ol>
        <p className="meta mt-14">
          {catalog ? `${catalog.items.length.toLocaleString("en")} pieces in the catalog` : "\u00a0"} · No account needed; your session
          lives on this device
        </p>
      </section>
    </div>
  );
}
