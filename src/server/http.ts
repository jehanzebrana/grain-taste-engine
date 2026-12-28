import { NextResponse } from "next/server";

/** Wrap a pure engine call as a POST handler with uniform error handling and a timing header. */
export function post<Req, Res>(fn: (body: Req) => Res) {
  return async (request: Request) => {
    let body: Req;
    try {
      body = (await request.json()) as Req;
    } catch {
      return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
    }
    try {
      const t0 = performance.now();
      const res = fn(body);
      return NextResponse.json(res, { headers: { "Server-Timing": `engine;dur=${(performance.now() - t0).toFixed(1)}` } });
    } catch (err) {
      console.error(err);
      return NextResponse.json({ error: "Engine error." }, { status: 500 });
    }
  };
}
