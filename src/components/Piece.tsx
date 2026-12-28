import { byline } from "@/lib/format";
import type { Item } from "@/lib/types";

/** Studio shots on pure white get breathing room; photographs run to the tile edge. */
function isCutout(item: Item): boolean {
  return item.id.startsWith("abo-") || item.source === "retail";
}

interface PieceImageProps {
  item: Item;
  /** Load immediately instead of lazily (above-the-fold cards). */
  eager?: boolean;
  /** Size the tile to the photograph's own proportions instead of a class-given ratio. */
  natural?: boolean;
  /**
   * Width / height of the tile, when it is fixed by a class. Photographs close to
   * that shape fill the tile; pass null to always show the whole image.
   */
  frame?: number | null;
  className?: string;
}

/** A photograph may lose at most this share of itself to fill its tile. */
const MAX_CROP = 0.22;

/**
 * A piece on its plinth. `multiply` lets white studio backgrounds melt into the
 * paper-coloured tile, while museum photographs keep their own ground.
 */
export function PieceImage({ item, eager = false, natural = false, frame = 1, className = "" }: PieceImageProps) {
  const cutout = isCutout(item);
  const shape = item.w / item.h;
  const fills = !cutout && !natural && frame !== null && 1 - Math.min(shape / frame, frame / shape) <= MAX_CROP;
  return (
    <div
      className={`overflow-hidden bg-plinth ${className}`}
      style={natural ? { aspectRatio: `${item.w} / ${item.h}` } : undefined}
    >
      <img
        src={item.img}
        alt={item.title}
        width={item.w}
        height={item.h}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        className={`h-full w-full select-none mix-blend-multiply ${fills ? "object-cover" : "object-contain"} ${
          cutout ? "p-[7%]" : ""
        }`}
      />
    </div>
  );
}

/** Title with maker and date beneath, the way a gallery label reads. */
export function PieceCaption({ item, className = "" }: { item: Item; className?: string }) {
  const line = byline(item);
  return (
    <div className={`min-w-0 ${className}`}>
      <p className="truncate font-display text-[0.95rem] leading-snug">{item.title}</p>
      {line && <p className="meta mt-0.5 truncate">{line}</p>}
    </div>
  );
}
