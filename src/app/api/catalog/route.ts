import { NextResponse } from "next/server";
import type { CatalogResponse } from "@/lib/types";
import { getIndex } from "@/server/store";

export const runtime = "nodejs";

export function GET() {
  const { items } = getIndex();
  const by = new Map<string, number>();
  for (const it of items) by.set(it.category, (by.get(it.category) ?? 0) + 1);
  const body: CatalogResponse = {
    items,
    categories: [...by].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
}
