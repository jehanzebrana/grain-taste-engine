import type { Edits, TasteEvent } from "@/lib/types";
import { buildProfile } from "@/engine/session";
import { getIndex } from "@/server/store";
import { post } from "@/server/http";

export const runtime = "nodejs";
export const POST = post((body: { events: TasteEvent[]; edits?: Edits }) => buildProfile(getIndex(), body.events ?? [], body.edits));
