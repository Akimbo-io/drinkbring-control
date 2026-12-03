/**
 * The Claude connector's HTTP handler, with its collaborators injected so the
 * tests (scripts/_mcp-http.test.mts) can drive the real MCP protocol over a
 * plain Request without a database: link shape check -> rate limit -> link to
 * member -> fresh stateless MCP server bound to that member.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer, type McpDeps } from "@/lib/mcp/tools";
import { hashToken, isWellFormedToken, rejectionMessage } from "@/lib/mcp/token-core";
import type { ActorResolution } from "@/lib/mcp/actor";
import type { SlidingWindowLimiter } from "@/lib/mcp/rate-limit";
import type { RequestActor } from "@/lib/request-actor";

export function mcpJsonError(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: status === 429 ? -32029 : -32001, message }, id: null }),
    { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } },
  );
}

export type McpHandlerDeps = {
  resolve: (token: string) => Promise<ActorResolution>;
  deps: McpDeps;
  limiter: SlidingWindowLimiter;
  onUsed?: (actor: RequestActor) => void;
};

export function createMcpHandler(h: McpHandlerDeps) {
  return async function handle(req: Request, token: string): Promise<Response> {
    if (req.method !== "POST") {
      return mcpJsonError(405, "Method not allowed. Use POST (MCP Streamable HTTP, stateless).", { allow: "POST" });
    }
    if (!isWellFormedToken(token)) return mcpJsonError(401, rejectionMessage("malformed"));

    const rate = h.limiter.check(hashToken(token).slice(0, 16));
    if (!rate.ok) {
      return mcpJsonError(429, `Твърде много заявки, изчакай ${rate.retryAfterSec} секунди. (Rate limited.)`, {
        "retry-after": String(rate.retryAfterSec),
      });
    }

    const who = await h.resolve(token);
    if (!who.ok) return mcpJsonError(who.status, who.message);
    h.onUsed?.(who.actor);

    const server = buildMcpServer(h.deps, who.actor, new URL(req.url).origin);
    // Stateless: one server + transport per request (Vercel serverless), plain
    // JSON responses instead of an SSE stream.
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(req);
  };
}
