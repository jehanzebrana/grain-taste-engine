import type { NextRequest as Req } from "@/lib/types";
import { nextAsk } from "@/engine/session";
import { getIndex } from "@/server/store";
import { post } from "@/server/http";

export const runtime = "nodejs";
export const POST = post((body: Req) => nextAsk(getIndex(), { ...body, events: body.events ?? [] }));
