/**
 * Own keys for outside services (Настройки → Връзки). Made-up keys and a fake
 * network: nothing leaves this computer. The service answers below are the real
 * shapes, recorded 3 Dec 2026 with a working and a made-up key.
 * Run: npx tsx --test scripts/_own-keys.test.mts
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://fake.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "server-secret-one",
  CLOUDCART_API_BASE: "https://drinkbring.com/api/v2",
  KIE_API_KEY: "server-kie-key",
  BUFFER_API_KEY: "server-buffer-key",
  BUFFER_ORG_ID: "server-org",
  REQUESTS_FROM: "server@example.com",
});
for (const k of ["GEMINI_API_KEY", "RESEND_API_KEY", "OPENAI_API_KEY"]) delete process.env[k];

const { sealKey, openKey, saveOwnKey, clearOwnKey, forgetOwnKeys, ownKeysReady } = await import("../src/lib/own-keys");
const { serviceKey, keySource, SERVICES } = await import("../src/lib/service-keys");
const { checkKey } = await import("../src/lib/connections");
const { CONNECTIONS } = await import("../src/lib/connections-info");
const { listChannels } = await import("../src/lib/buffer");
const { emailSender } = await import("../src/lib/resend");
const route = await import("../src/app/api/settings/connections/route");

const KEY = "my-own-secret-key-ABCD1234";
type Row = { service: string; cipher: string | null; last4: string | null; extra: Record<string, unknown>; updated_at: string };
let table: Row[] | "missing" | "down" = [];
let dbReads = 0;
let dbBodies: string[] = [];
let answer: (url: string, init?: RequestInit) => Response | Promise<Response> = () => new Response("", { status: 500 });
let asked: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
const logged: string[] = [];

const realFetch = globalThis.fetch;
const realConsole = { error: console.error, warn: console.warn, log: console.log };
for (const k of ["error", "warn"] as const) console[k] = (...a: unknown[]) => void logged.push(a.join(" "));
after(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realConsole);
});

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://fake.supabase.co")) {
    if (!url.includes("/service_keys")) return Response.json([]);
    if (table === "missing") return Response.json({ code: "PGRST205", message: "no table" }, { status: 404 });
    if (table === "down") return Response.json({ code: "XX000", message: "down" }, { status: 500 });
    if ((init?.method ?? "GET") === "GET") {
      dbReads += 1;
      return Response.json(table);
    }
    dbBodies.push(String(init?.body));
    const row = JSON.parse(String(init?.body)) as Row;
    table = [...table.filter((r) => r.service !== row.service), { ...row, updated_at: "2026-12-04T10:00:00Z" }];
    return new Response(null, { status: 201 });
  }
  asked.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: String(init?.body ?? "") });
  return answer(url, init);
}) as typeof fetch;

beforeEach(() => {
  table = [];
  dbReads = 0;
  dbBodies = [];
  asked = [];
  logged.length = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "server-secret-one";
  forgetOwnKeys();
});

// ---- the lock -------------------------------------------------------------
test("a sealed key opens again, and does not contain the key", () => {
  const sealed = sealKey("kie", KEY)!;
  assert.equal(openKey("kie", sealed), KEY);
  assert.ok(!sealed.includes(KEY) && !Buffer.from(sealed.split(":")[1], "base64").toString("latin1").includes(KEY));
  assert.notEqual(sealKey("kie", KEY), sealed, "the same key never looks the same twice");
});
test("it does not open for another service, with another secret, or when damaged", () => {
  const sealed = sealKey("kie", KEY)!;
  assert.equal(openKey("openai", sealed), null);
  const raw = Buffer.from(sealed.split(":")[1], "base64");
  raw[raw.length - 1] ^= 1;
  assert.equal(openKey("kie", `v1:${raw.toString("base64")}`), null);
  for (const junk of ["", "v1:", "v2:AAAA", "nonsense", "v1:AAAA"]) assert.equal(openKey("kie", junk), null);
  process.env.SUPABASE_SERVICE_ROLE_KEY = "server-secret-two";
  assert.equal(openKey("kie", sealed), null);
});

// ---- which key is used ------------------------------------------------------
test("no own key: the server key, or none", async () => {
  assert.equal(await serviceKey("kie"), "server-kie-key");
  assert.equal(await keySource("kie"), "server");
  assert.equal(await serviceKey("gemini"), null);
  assert.equal(await keySource("gemini"), "none");
});
test("a saved own key wins, and only its sealed form reaches the database", async () => {
  assert.deepEqual(await saveOwnKey("kie", KEY, {}, "user-1"), { ok: true });
  assert.equal(await serviceKey("kie"), KEY);
  assert.equal(await keySource("kie"), "own");
  assert.equal(dbBodies.length, 1);
  assert.ok(!dbBodies[0].includes(KEY));
  assert.equal(JSON.parse(dbBodies[0]).last4, "1234");
  assert.equal(await serviceKey("buffer"), "server-buffer-key", "other services keep theirs");
});
test("removing it goes back to the server key and empties the sealed key", async () => {
  await saveOwnKey("kie", KEY, {}, "user-1");
  assert.deepEqual(await clearOwnKey("kie", "user-1"), { ok: true });
  assert.equal(await serviceKey("kie"), "server-kie-key");
  assert.equal((table as Row[])[0].cipher, null);
  assert.equal((table as Row[])[0].last4, null);
});
test("a key sealed with another server secret: the server key is used and it is called broken", async () => {
  await saveOwnKey("kie", KEY, {}, "user-1");
  process.env.SUPABASE_SERVICE_ROLE_KEY = "server-secret-two";
  forgetOwnKeys();
  assert.equal(await serviceKey("kie"), "server-kie-key");
  assert.equal(await keySource("kie"), "broken");
});
test("no table yet, or a broken database: the server key, and nothing can be saved", async () => {
  for (const state of ["missing", "down"] as const) {
    table = state;
    forgetOwnKeys();
    assert.equal(await serviceKey("kie"), "server-kie-key");
    assert.equal(await ownKeysReady(), false);
    const r = await saveOwnKey("kie", KEY, {}, "user-1");
    assert.equal(r.ok, false);
    assert.ok(!logged.join(" ").includes(KEY));
  }
});
test("a short database outage keeps the own key already known", async () => {
  await saveOwnKey("kie", KEY, {}, "user-1");
  assert.equal(await serviceKey("kie"), KEY);
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000;
  try {
    table = "down";
    assert.equal(await serviceKey("kie"), KEY);
  } finally {
    Date.now = realNow;
  }
});
test("300 questions read the database once, together or one after another", async () => {
  await Promise.all(Array.from({ length: 250 }, () => serviceKey("cloudcart")));
  for (let i = 0; i < 50; i++) await serviceKey("cloudcart");
  assert.equal(dbReads, 1);
});

// ---- is the key accepted? -----------------------------------------------------
const LEAK = { account_email: "person@example.com", api_key: KEY, error: `Incorrect API key provided: ${KEY}` };
const GOOD: Record<string, () => Response> = {
  anthropic: () => Response.json({ data: [{ id: "m" }], ...LEAK }),
  openai: () => Response.json({ data: [], ...LEAK }),
  kie: () => Response.json({ code: 200, msg: "success", data: 12.5 }),
  serpapi: () => Response.json({ total_searches_left: 207, ...LEAK }),
  buffer: () => Response.json({ data: { account: { organizations: [{ id: "o" }] }, channels: [{ service: "facebook" }] } }),
  resend: () => Response.json({ data: [] }),
  gemini: () => Response.json({ models: [] }),
  brandfetch: () => new Response("png"),
  cloudcart: () => Response.json({ data: [], meta: { page: { total: 3084 } } }, { headers: { "x-ratelimit-limit": "100" } }),
};
const BAD: Record<string, () => Response> = {
  anthropic: () => Response.json({ ...LEAK, type: "error" }, { status: 401 }),
  openai: () => Response.json(LEAK, { status: 401 }),
  kie: () => Response.json({ code: 401, msg: "Unauthorized" }),
  serpapi: () => Response.json(LEAK, { status: 401 }),
  buffer: () => Response.json({ errors: [{ message: "Access token is not valid" }] }, { status: 401 }),
  resend: () => Response.json({ statusCode: 400, message: "API key is invalid", name: "validation_error" }, { status: 400 }),
  gemini: () => Response.json({ error: { code: 400, message: `API key not valid ${KEY}` } }, { status: 400 }),
  brandfetch: () => Response.json({ error: "client_id_invalid_signature" }, { status: 403 }),
  cloudcart: () => Response.json({ errors: [{ status: "401" }] }, { status: 401 }),
};
for (const s of SERVICES) {
  test(`${s}: accepted, rejected, not answering; the key never shows`, async () => {
    const seen: string[] = [];
    const ask = async (a: () => Response | Promise<Response>) => {
      answer = a;
      const r = await checkKey(s, KEY);
      seen.push(JSON.stringify(r));
      return r.result;
    };
    assert.equal(await ask(GOOD[s]), "ok");
    assert.equal(await ask(BAD[s]), "rejected");
    assert.equal(await ask(() => new Response("oops", { status: 503 })), "unreachable");
    assert.equal(await ask(() => new Response("slow down", { status: 429 })), "unreachable");
    assert.equal(await ask(() => Promise.reject(new Error(`network ${KEY}`))), "unreachable");
    assert.ok(asked.every((a) => JSON.stringify(a).includes(KEY)), "the key that was typed is the one checked");
    const all = seen.join(" ") + logged.join(" ");
    assert.ok(!all.includes(KEY) && !all.includes("person@example.com"), all);
  });
}
test("works, but a person should look", async () => {
  answer = () => Response.json({ code: 200, data: -32.44 });
  assert.equal((await checkKey("kie", KEY)).result, "attention");
  answer = () => Response.json({ total_searches_left: 0 });
  assert.equal((await checkKey("serpapi", KEY)).result, "attention");
  answer = () => Response.json({ data: { account: { organizations: [{ id: "o" }] }, channels: [] } });
  assert.equal((await checkKey("buffer", KEY)).result, "attention");
  answer = () => new Response("", { status: 402 });
  assert.equal((await checkKey("cloudcart", KEY)).result, "attention");
  answer = () => Response.json({ name: "restricted_api_key" }, { status: 401 });
  assert.equal((await checkKey("resend", KEY)).result, "ok");
});
test("every service has a line on the screen", () => {
  assert.deepEqual(CONNECTIONS.map((c) => c.id).filter((i) => i !== "supabase").sort(), [...SERVICES].sort());
});

// ---- things tied to one account ---------------------------------------------
test("Buffer: an own key forgets the server's organisation and channels", async () => {
  answer = (_u, init) => {
    const q = String(init?.body);
    const who = new Headers(init?.headers).get("authorization");
    if (q.includes("GetOrganizations")) return Response.json({ data: { account: { organizations: [{ id: "own-org" }] } } });
    return Response.json({ data: { channels: [{ id: "1", name: who?.includes(KEY) ? "own" : "server", service: "facebook" }] } });
  };
  assert.equal((await listChannels())[0].name, "server");
  assert.ok(asked.at(-1)!.body.includes("server-org"));
  await saveOwnKey("buffer", KEY, {}, "user-1");
  assert.equal((await listChannels())[0].name, "own");
  assert.ok(asked.at(-1)!.body.includes("own-org") && !asked.at(-1)!.body.includes("server-org"));
  await clearOwnKey("buffer", "user-1");
  assert.equal((await listChannels())[0].name, "server");
});
test("Resend: an own key uses its own sender", async () => {
  assert.equal(await emailSender(), "server@example.com");
  await saveOwnKey("resend", KEY, { from: "DrinkBring <news@drinkbring.com>" }, "user-1");
  assert.equal(await emailSender(), "DrinkBring <news@drinkbring.com>");
});

// ---- the endpoint ---------------------------------------------------------------
test("without a login nothing can be saved or removed", async () => {
  for (const [method, fn] of [["POST", route.POST], ["DELETE", route.DELETE]] as const) {
    const res = await fn(new Request("https://x/api", { method, body: JSON.stringify({ service: "kie", key: KEY }) }));
    assert.equal(res.status, 401);
  }
  assert.equal(dbBodies.length, 0);
  assert.equal(asked.length, 0);
});
