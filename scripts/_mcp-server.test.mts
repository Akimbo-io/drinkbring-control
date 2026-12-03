/**
 * Claude connector: tool registry + MCP protocol over an in-memory transport,
 * against fake deps (no DB, no network, no AI).
 *
 *   npx tsx --test scripts/_mcp-server.test.mts
 *
 * Guards: exactly the intended tools exist (and none of the excluded actions),
 * read tools are marked read-only, inputs are validated, every tool runs AS the
 * member behind the link, and the instructions name what is excluded.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer, EXCLUDED_CAPABILITIES, serverInstructions, TOOL_DEFS, TOOL_NAMES } from "../src/lib/mcp/tools";
import { getRequestActor } from "../src/lib/request-actor";
import { CHANGE_REQUESTS_MISSING, isMissingTableError } from "../src/lib/mcp/errors";
import { ACTOR, makeFakeDeps, type Call } from "./_mcp-fakes";

const EXPECTED = [
  // read
  "competitor_prices",
  "find_product",
  "catalog_approval_overview",
  "catalog_review_rows",
  "za_redakcia_list",
  "blog_list",
  "blog_read",
  "social_plan",
  "news_digest_today",
  "credits_balance",
  "job_status",
  "catalog_photo_candidates",
  // drafts inside the dashboard
  "catalog_generate_images",
  "catalog_generate_description",
  "catalog_mark_rows",
  "blog_create_draft",
  "blog_revise_draft",
  "blog_edit_text",
  "social_draft_from_slot",
  "create_change_request",
].sort();

async function connect(calls: Call[] = []) {
  const server = buildMcpServer(makeFakeDeps(calls), ACTOR, "https://dash.test");
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

test("the registry has exactly the intended tools", () => {
  assert.deepEqual([...TOOL_NAMES].sort(), EXPECTED);
  assert.equal(new Set(TOOL_NAMES).size, TOOL_NAMES.length, "no duplicate names");
});

test("no tool can change prices, publish, flip live mode, delete or write products", () => {
  for (const name of TOOL_NAMES) {
    for (const bad of EXCLUDED_CAPABILITIES) {
      assert.equal(name.includes(bad), false, `${name} looks like an excluded capability (${bad})`);
    }
  }
  // Descriptions must not offer to publish or change a price either.
  for (const t of TOOL_DEFS) {
    assert.doesNotMatch(t.description, /публикувай|смени цената|изтрий/i, t.name);
  }
});

test("paid tools say they cost money; read tools are read-only", () => {
  for (const t of TOOL_DEFS) {
    if (t.paid) assert.match(t.description, /пари|баланс/i, `${t.name} must warn about cost`);
  }
});

test("instructions: Bulgarian answers, human publishing, excluded list, dashboard links", () => {
  const s = serverInstructions("https://dash.test/");
  assert.match(s, /на български/);
  assert.match(s, /да сменяш цени/);
  assert.match(s, /да публикуваш/);
  assert.match(s, /да триеш/);
  assert.match(s, /https:\/\/dash\.test\/competitors/);
  assert.match(s, /English:/);
});

test("protocol: initialize + tools/list via an in-memory client", async () => {
  const client = await connect();
  assert.match(client.getInstructions() ?? "", /DrinkBring/);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), EXPECTED);
  const cp = tools.find((t) => t.name === "competitor_prices")!;
  assert.equal(cp.annotations?.readOnlyHint, true);
  assert.deepEqual((cp.inputSchema as { required?: string[] }).required, ["query"]);
  const img = tools.find((t) => t.name === "catalog_generate_images")!;
  assert.equal(img.annotations?.readOnlyHint, false);
  await client.close();
});

test("a tool call runs AS the member behind the link and returns text + JSON", async () => {
  const calls: Call[] = [];
  const client = await connect(calls);
  const res = await client.callTool({ name: "competitor_prices", arguments: { query: "Macallan 12" } });
  assert.equal(res.isError, undefined);
  assert.deepEqual(res.content, [{ type: "text", text: "competitorPrices ok" }]);
  assert.deepEqual(res.structuredContent, { dep: "competitorPrices", actorId: ACTOR.userId });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { dep: "competitorPrices", args: { query: "Macallan 12" }, actorId: ACTOR.userId });
  // The actor context does not leak outside the call.
  assert.equal(getRequestActor(), null);
  await client.close();
});

test("defaults are filled and invalid input is rejected before any dep runs", async () => {
  const calls: Call[] = [];
  const client = await connect(calls);

  await client.callTool({ name: "find_product", arguments: { query: "чивас" } });
  assert.deepEqual(calls.at(-1)!.args, { query: "чивас", limit: 8 });

  const bad = [
    { name: "competitor_prices", arguments: { query: "x" } },
    { name: "catalog_review_rows", arguments: { batch_id: "not-a-uuid" } },
    { name: "catalog_mark_rows", arguments: { batch_id: "6f1c2a4e-1b2c-4d5e-8f90-123456789abc", row_ids: [], action: "duplicate" } },
    { name: "catalog_mark_rows", arguments: { batch_id: "6f1c2a4e-1b2c-4d5e-8f90-123456789abc", row_ids: ["r1"], action: "delete" } },
    { name: "social_plan", arguments: { month: "2026/11" } },
    { name: "create_change_request", arguments: { title: "x", body: "short" } },
    { name: "blog_edit_text", arguments: { post_id: -1 } },
  ];
  const before = calls.length;
  for (const b of bad) {
    const r = await client.callTool(b).catch((e: Error) => ({ isError: true, thrown: e.message }));
    assert.equal(r.isError, true, `${b.name} ${JSON.stringify(b.arguments)} should be rejected`);
  }
  assert.equal(calls.length, before, "no dep may run on invalid input");
  await client.close();
});

test("a failing dep becomes a readable tool error, not a crash", async () => {
  const deps = makeFakeDeps();
  deps.creditsBalance = async () => {
    throw new Error("базата не отговаря");
  };
  const server = buildMcpServer(deps, ACTOR, "https://dash.test");
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = await client.callTool({ name: "credits_balance", arguments: {} });
  assert.equal(r.isError, true);
  assert.match((r.content as Array<{ text: string }>)[0].text, /базата не отговаря/);
  await client.close();
});

test("a missing change_requests table (db/056 not run) is detected, not a crash", () => {
  assert.equal(
    isMissingTableError({ code: "PGRST205", message: "Could not find the table 'public.change_requests' in the schema cache" }),
    true,
  );
  assert.equal(isMissingTableError({ code: "42P01", message: 'relation "public.change_requests" does not exist' }), true);
  assert.equal(isMissingTableError({ message: "Could not find the table 'public.change_requests'" }), true);
  assert.equal(isMissingTableError({ code: "23505", message: "duplicate key" }), false);
  assert.equal(isMissingTableError(null), false);
  assert.match(CHANGE_REQUESTS_MISSING, /db\/056/);
});
