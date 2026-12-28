"use client";

import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { track } from "@/lib/analytics";
import type { Item } from "@/lib/types";
import { PieceImage } from "./Piece";

interface Detail {
  item: Item;
  /** Earlier reactions that explain why this piece was suggested. */
  because?: Item[];
}

const DetailContext = createContext<(detail: Detail) => void>(() => undefined);

/** Opens the piece drawer from anywhere: `const showDetail = useDetail()`. */
export const useDetail = () => useContext(DetailContext);

export function DetailProvider({ children }: { children: ReactNode }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const open = useCallback((next: Detail) => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setDetail(next);
    track("detail_open", { id: next.item.id });
  }, []);

  const close = useCallback(() => {
    setDetail(null);
    returnFocus.current?.focus();
  }, []);

  return (
    <DetailContext.Provider value={open}>
      {children}
      <AnimatePresence>{detail && <Drawer key={detail.item.i} detail={detail} onClose={close} />}</AnimatePresence>
    </DetailContext.Provider>
  );
}

function Drawer({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const { item, because } = detail;
  const panel = useRef<HTMLDivElement>(null);
  // A side panel on wide screens, a bottom sheet on phones (matches the sm: breakpoint).
  const [offstage] = useState(() =>
    window.matchMedia("(min-width: 40rem)").matches ? { x: "100%", y: 0 } : { x: 0, y: "100%" },
  );

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panel.current) return;
      // Keep focus inside the dialog.
      const focusable = panel.current.querySelectorAll<HTMLElement>("a[href], button");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const facts = useMemo(
    () =>
      [
        ["Maker", item.maker],
        ["Date", item.date],
        ["Origin", item.origin],
        ["Materials", item.materials],
        ["Dimensions", item.dims],
        ["Category", item.category],
      ].filter((row): row is [string, string] => Boolean(row[1])),
    [item],
  );

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-end sm:items-stretch">
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-ink/30"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={item.title}
        className="relative flex max-h-[90dvh] w-full flex-col overflow-y-auto overscroll-contain bg-paper-raised shadow-2xl sm:max-h-none sm:w-[27rem] sm:border-l sm:border-rule"
        initial={offstage}
        animate={{ x: 0, y: 0 }}
        exit={offstage}
        transition={{ type: "spring", stiffness: 380, damping: 38 }}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-paper-raised/95 px-5 py-3">
          <p className="meta">{item.category}</p>
          <button data-autofocus onClick={onClose} className="meta -mr-2 px-2 py-1 text-ink hover:text-accent">
            Close
          </button>
        </div>

        <PieceImage item={item} eager frame={null} className="aspect-square w-full shrink-0" />

        <div className="flex flex-col gap-6 px-5 py-6">
          <h2 className="display text-[1.75rem]">{item.title}</h2>

          <dl className="grid grid-cols-[6.5rem_1fr] gap-y-2.5 border-y border-rule py-4 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="meta pt-0.5">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {because && because.length > 0 && (
            <div>
              <p className="meta mb-2">Suggested because you liked</p>
              <ul className="flex gap-2">
                {because.map((b) => (
                  <li key={b.i} className="w-16">
                    <PieceImage item={b} className="aspect-square" />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <a href={item.url} target="_blank" rel="noreferrer" className="btn btn-primary self-start">
              View at source
              <span aria-hidden>↗</span>
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <p className="text-xs leading-relaxed text-ink-soft">{item.credit}</p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
