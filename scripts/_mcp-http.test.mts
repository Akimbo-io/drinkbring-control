/**
 * Claude connector: the HTTP handler (src/lib/mcp/handler.ts) end to end over a
 * plain Request, with the link lookup and the tools faked (no DB, no network).
 *
 *   npx tsx --test scripts/_mcp-http.test.mts
 *
 * Guards: bad / unknown / revoked / deactivated links get 401 with a clear
 * Bulgarian message, the rate limit answers 429, GET is 405 (stateless), and a
 * good link completes the MCP handshake, lists the tools and calls one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHandler } from "../src/lib/mcp/handler";
import { generateToken, rejectionMessage } from "../src/lib/mcp/token-core";
import { SlidingWindowLimiter } from "../src/lib/mcp/rate-limit";
import type { ActorResolution } from "../src/lib/mcp/actor";
import { TOOL_NAMES } from "../src/lib/mcp/tools";
import { ACTOR, makeFakeDeps } from "./_mcp-fakes";

const GOOD = generateToken();
const REVOKED = generateToken();
const INACTIVE = generateToken();

async function resolve(token: string): Promise<ActorResolution> {
  if (token === GOOD) return { ok: true, actor: ACTOR };
  if (token === REVOKED) return { ok: false, status: 401, message: rejectionMessage("revoked") };
  if (token === INACTIVE) return { ok: false, status: 401, message: rejectionMessage("inactive") };
  return { ok: false, status: 401, message: rejectionMessage("unknown") };
}

function handler(limit = 100) {
  const used: string[] = [];
  const h = createMcpHandler({
    resolve,
    deps: makeFakeDeps(),
    limiter: new SlidingWindowLimiter(limit, 60_000),
    onUsed: (a) => used.push(a.tokenId),
  });
  return { h, used };
}

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

function rpc(token: string, body: unknown) {
  return new Request(`https://dash.test/api/mcp/${token}`, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
}

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

async function errorMessage(res: Response): Promise<string> {
  const j = (await res.json()) as { error?: { message?: string } };
  return j.error?.message ?? "";
}

test("malformed link: 401, no lookup", async () => {
  const { h, used } = handler();
  const res = await h(rpc("dbc_bad", INIT), "dbc_bad");
  assert.equal(res.status, 401);
  assert.match(await errorMessage(res), /Невалидна връзка/);
  assert.equal(used.length, 0);
});

test("unknown, revoked and deactivated links: 401 with a clear reason", async () => {
  const { h } = handler();
  const unknown = await h(rpc(generateToken(), INIT), generateToken());
  assert.equal(unknown.status, 401);
  const rev = await h(rpc(REVOKED, INIT), REVOKED);
  assert.equal(rev.status, 401);
  assert.match(await errorMessage(rev), /спряна/);
  const inactive = await h(rpc(INACTIVE, INIT), INACTIVE);
  assert.equal(inactive.status, 401);
  assert.match(await errorMessage(inactive), /спрян/);
});

test("GET is 405 in stateless mode", async () => {
  const { h } = handler();
  const res = await h(new Request(`https://dash.test/api/mcp/${GOOD}`, { method: "GET" }), GOOD);
  assert.equal(res.status, 405);
});

test("rate limit: 429 with retry-after", async () => {
  const { h } = handler(2);
  assert.equal((await h(rpc(GOOD, INIT), GOOD)).status, 200);
  assert.equal((await h(rpc(GOOD, INIT), GOOD)).status, 200);
  const third = await h(rpc(GOOD, INIT), GOOD);
  assert.equal(third.status, 429);
  assert.ok(Number(third.headers.get("retry-after")) >= 1);
});

test("good link: initialize, tools/list and a tool call over HTTP", async () => {
  const { h, used } = handler();
  const init = await h(rpc(GOOD, INIT), GOOD);
  assert.equal(init.status, 200);
  const initBody = (await init.json()) as { result: { serverInfo: { name: string }; instructions: string } };
  assert.equal(initBody.result.serverInfo.name, "drinkbring-dashboard");
  assert.match(initBody.result.instructions, /на български/);
  assert.deepEqual(used, [ACTOR.tokenId]);

  const list = await h(rpc(GOOD, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }), GOOD);
  assert.equal(list.status, 200);
  const listBody = (await list.json()) as { result: { tools: Array<{ name: string }> } };
  assert.deepEqual(listBody.result.tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());

  const call = await h(
    rpc(GOOD, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "credits_balance", arguments: {} } }),
    GOOD,
  );
  assert.equal(call.status, 200);
  const callBody = (await call.json()) as { result: { content: Array<{ text: string }>; structuredContent: { actorId: string } } };
  assert.equal(callBody.result.content[0].text, "creditsBalance ok");
  assert.equal(callBody.result.structuredContent.actorId, ACTOR.userId);
});
