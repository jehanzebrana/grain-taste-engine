/**
 * Product analytics sink. In this demo events go to the function log as one
 * structured line each (queryable in the host's log explorer); in production
 * this is where they would be forwarded to a warehouse.
 */
export const runtime = "nodejs";

interface LogEvent {
  name: string;
  t: number;
  props?: Record<string, unknown>;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { session?: string; events?: LogEvent[] };
    for (const e of (body.events ?? []).slice(0, 100)) {
      if (typeof e?.name !== "string") continue;
      console.log(JSON.stringify({ kind: "analytics", session: String(body.session ?? "").slice(0, 40), name: e.name.slice(0, 60), t: e.t, props: e.props }));
    }
  } catch {
    // Analytics must never break the product.
  }
  return new Response(null, { status: 204 });
}
