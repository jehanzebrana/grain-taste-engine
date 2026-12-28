"use client";

import { AnimatePresence, motion } from "motion/react";
import { useToasts } from "@/lib/toast";

export function Toasts() {
  const toasts = useToasts();
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6"
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.p
            key={t.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="rounded-sm bg-ink px-4 py-2.5 text-sm text-paper shadow-lg"
          >
            {t.message}
          </motion.p>
        ))}
      </AnimatePresence>
    </div>
  );
}
