"use client";

import { useMemo } from "react";
import type { Item } from "@/lib/types";
import { PieceImage } from "./Piece";

const COLUMNS = 4;
const PER_COLUMN = 7;

/**
 * A slow, endless drift of real catalog pieces. Each column holds its strip
 * twice and slides by exactly one strip, so the loop has no seam.
 */
export function Mosaic({ items }: { items: Item[] }) {
  const columns = useMemo(() => {
    // Evenly spaced picks across the catalog give a varied but stable selection.
    const stride = Math.max(1, Math.floor(items.length / (COLUMNS * PER_COLUMN)));
    return Array.from({ length: COLUMNS }, (_, c) =>
      Array.from({ length: PER_COLUMN }, (_, r) => items[((c * PER_COLUMN + r) * stride + c) % items.length]),
    );
  }, [items]);

  return (
    <div
      aria-hidden
      className="grid h-full grid-cols-3 gap-3 overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)] sm:grid-cols-4 sm:gap-4"
    >
      {columns.map((column, c) => (
        <div key={c} className={c === COLUMNS - 1 ? "hidden sm:block" : ""}>
          <div className={`flex flex-col ${c % 2 === 0 ? "animate-drift-up" : "animate-drift-down"}`}>
            {[...column, ...column].map((item, k) => (
              <PieceImage key={k} item={item} eager={k < 4} natural className="mb-3 w-full sm:mb-4" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
