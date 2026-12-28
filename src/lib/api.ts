import type {
  CatalogResponse,
  Edits,
  NextRequest,
  NextResponse,
  Profile,
  RecsRequest,
  RecsResponse,
  TasteEvent,
} from "./types";

/** The single client for the taste engine. */
const RETRY_DELAYS_MS = [350, 1100];

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(`${path} responded ${res.status}`);
  return (await res.json()) as T;
}

/** Quietly retries transient failures; an aborted call is never retried. */
async function withRetry<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (signal?.aborted || attempt >= RETRY_DELAYS_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return withRetry(
    () =>
      request<T>(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      }),
    signal,
  );
}

let catalogPromise: Promise<CatalogResponse> | null = null;

export const api = {
  next(req: NextRequest, signal?: AbortSignal): Promise<NextResponse> {
    return post("/api/next", req, signal);
  },

  profile(req: { events: TasteEvent[]; edits: Edits }, signal?: AbortSignal): Promise<Profile> {
    return post("/api/profile", req, signal);
  },

  recs(req: RecsRequest, signal?: AbortSignal): Promise<RecsResponse> {
    return post("/api/recs", req, signal);
  },

  /** Fetched once and kept in memory; a failed load is forgotten so the next caller retries. */
  catalog(): Promise<CatalogResponse> {
    catalogPromise ??= withRetry(() => request<CatalogResponse>("/api/catalog", {})).catch((err) => {
      catalogPromise = null;
      throw err;
    });
    return catalogPromise;
  },
};

/** Fire-and-forget delivery for analytics batches; survives page unload. */
export function sendLog(events: { name: string; t: number; props?: object }[]) {
  if (events.length === 0) return;
  const body = JSON.stringify({ events });
  const sent = navigator.sendBeacon?.("/api/log", new Blob([body], { type: "application/json" }));
  if (!sent) {
    void fetch("/api/log", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  }
}
