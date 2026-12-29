"use client";

import { motion } from "motion/react";
import type { ModePref } from "@/lib/store";

const OPTIONS: { value: ModePref; label: string; hint: string }[] = [
  { value: "auto", label: "Auto", hint: "Let Grain choose how to ask" },
  { value: "grid", label: "Moodboard", hint: "Pick from a board of pieces" },
  { value: "duel", label: "Duel", hint: "Choose between two pieces" },
  { value: "swipe", label: "Swipe", hint: "React to one piece at a time" },
];

interface ModeSwitcherProps {
  value: ModePref;
  onChange: (mode: ModePref) => void;
}

/** Lets the user override how the engine asks. */
export function ModeSwitcher({ value, onChange }: ModeSwitcherProps) {
  const move = (step: number) => {
    const at = OPTIONS.findIndex((o) => o.value === value);
    onChange(OPTIONS[(at + step + OPTIONS.length) % OPTIONS.length].value);
  };
  return (
    <div
      role="radiogroup"
      aria-label="How to ask"
      className="flex gap-5"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        e.stopPropagation();
        move(e.key === "ArrowRight" ? 1 : -1);
      }}
    >
      {OPTIONS.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            title={option.hint}
            onClick={(e) => {
              onChange(option.value);
              // A mouse or touch pick hands the arrow keys back to the stage; keyboard users keep roving focus.
              if (e.detail > 0) e.currentTarget.blur();
            }}
            className={`meta relative py-2 transition-colors hover:text-ink ${active ? "text-ink" : ""}`}
          >
            {option.label}
            {active && (
              <motion.span
                layoutId="mode-underline"
                aria-hidden
                className="absolute inset-x-0 bottom-0.5 h-px bg-accent"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
