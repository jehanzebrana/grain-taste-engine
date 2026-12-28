import type { RecsRequest } from "@/lib/types";
import { recommend } from "@/engine/session";
import { getIndex } from "@/server/store";
import { post } from "@/server/http";

export const runtime = "nodejs";
export const POST = post((body: RecsRequest) => recommend(getIndex(), { ...body, events: body.events ?? [] }));
