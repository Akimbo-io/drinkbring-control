/**
 * /api/mcp/<personal-token> — the Claude connector ("Връзка с Claude").
 *
 * A remote MCP server (Streamable HTTP, stateless JSON mode) that claude.ai,
 * Claude desktop and Claude Code connect to with a personal secret link made in
 * Настройки → Връзка с Claude. Each request (src/lib/mcp/handler.ts):
 *   1. checks the link's shape and a light per-link rate limit,
 *   2. resolves it to a dashboard member (sha256 lookup in app_settings, constant-
 *      time compare; revoked/unknown/deactivated = 401 with a Bulgarian message),
 *   3. builds a fresh MCP server whose tools run AS that member
 *      (src/lib/request-actor.ts): same permission checks, credits and Дневник
 *      entries as the dashboard, tagged via "claude".
 *
 * Tools: src/lib/mcp/tools.ts (registry) + src/lib/mcp/deps.ts (reuse of the
 * existing libs and routes). No price changes, no CloudCart product writes, no
 * publishing, no live-mode switch, no deletes. Long jobs return a job id and run
 * in after() within this route's 300 s budget.
 *
 * Self-authenticating: listed in PUBLIC_ENDPOINTS (src/lib/supabase/middleware.ts)
 * so the session gate does not bounce it to /login.
 */
import { after } from "next/server";
import { createMcpHandler } from "@/lib/mcp/handler";
import { realDeps } from "@/lib/mcp/deps";
import { resolveActor } from "@/lib/mcp/actor";
import { touchMcpToken } from "@/lib/mcp/token-store";
import { mcpLimiter } from "@/lib/mcp/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Article generation (1-3 min) and the catalog scene run in after() inside this budget.
export const maxDuration = 300;

type Ctx = { params: Promise<{ token: string }> };

const handle = createMcpHandler({
  resolve: resolveActor,
  deps: realDeps,
  limiter: mcpLimiter,
  onUsed: (actor) => after(() => touchMcpToken(actor.tokenId)),
});

export async function POST(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  return handle(req, token);
}

// Stateless mode has no server-initiated stream or session to close.
export async function GET(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  return handle(req, token);
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  return handle(req, token);
}
