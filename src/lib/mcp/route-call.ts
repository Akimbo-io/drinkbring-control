/**
 * Call an existing API route handler in-process, exactly as the browser would,
 * so the Claude connector reuses its validation, credit gate, metering and
 * activity log instead of re-implementing them. Must run inside runAsActor()
 * (src/lib/request-actor.ts): that is what makes the route's getAuthUser()
 * see the member behind the personal link.
 */
import { NextRequest } from "next/server";

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;

export type RouteResult<T> = { status: number; ok: boolean; data: T | null };

export async function callRoute<T = Record<string, unknown>>(
  handler: Handler,
  opts: { path: string; method?: "GET" | "POST" | "PATCH"; body?: unknown; params?: Record<string, string> },
): Promise<RouteResult<T>> {
  const method = opts.method ?? "POST";
  const req = new NextRequest(new URL(opts.path, "http://mcp.internal"), {
    method,
    headers: { "content-type": "application/json" },
    ...(method === "GET" ? {} : { body: JSON.stringify(opts.body ?? {}) }),
  });
  const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) });
  const data = (await res.json().catch(() => null)) as T | null;
  return { status: res.status, ok: res.ok, data };
}

/** The Bulgarian error a route answered with, or a generic one. */
export function routeError(r: RouteResult<{ error?: string; message?: string }>): string {
  return r.data?.message || r.data?.error || `HTTP ${r.status}`;
}
