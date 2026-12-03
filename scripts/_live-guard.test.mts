/**
 * The live/test switch inside the shop and Buffer connections. Fake keys and a
 * fake network: nothing leaves this computer.
 * Run: npx tsx --test scripts/_live-guard.test.mts
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const saved = { ...process.env };
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://fake.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake",
  CLOUDCART_API_BASE: "https://drinkbring.com/api/v2",
  CLOUDCART_API_KEY: "fake",
  BUFFER_API_KEY: "fake",
});
delete process.env.LIVE_MODE_LOCKED;

const cc = await import("../src/lib/cloudcart");
const { createPost } = await import("../src/lib/buffer");

/** What the settings table answers: a switch position, or a broken database. */
let switchAnswers: Array<"live" | "test" | "missing" | "hiccup" | "broken"> = [];
let outside: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  outside = [];
  delete process.env.LIVE_MODE_LOCKED;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://fake.supabase.co")) {
      const a = switchAnswers.length > 1 ? switchAnswers.shift() : switchAnswers[0];
      if (a === "hiccup") return new Response("busy", { status: 503 });
      if (a === "broken") return new Response("down", { status: 500 });
      // PostgREST: maybeSingle() over GET asks for a plain array.
      return Response.json(a === "missing" ? [] : [{ value: { enabled: a === "live" } }]);
    }
    outside.push(`${init?.method ?? "GET"} ${url}`);
    return Response.json(
      { data: { id: "1", createPost: { post: { id: "p" } } } },
      { headers: { "x-ratelimit-limit": "600000", "x-ratelimit-remaining": "500000", "x-ratelimit-reset": "1780143020" } },
    );
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (k === "LIVE_MODE_LOCKED" && !(k in saved)) delete process.env[k];
});

const WRITES: Record<string, () => Promise<unknown>> = {
  patchVariantPrice: () => cc.patchVariantPrice(1, 100),
  patchVariantQuantity: () => cc.patchVariantQuantity(1, 5),
  patchProductDescription: () => cc.patchProductDescription(1, "x"),
  patchProductTags: () => cc.patchProductTags(1, ["x"]),
  setProductVendor: () => cc.setProductVendor(1, 2),
  linkRelatedProducts: () => cc.linkRelatedProducts(1, [2]),
  createProduct: () => cc.createProduct({ name: "x", categoryId: 1, active: "yes", draft: "yes" }, 1),
  createVariant: () => cc.createVariant({ productId: 1, price: 1, sku: "x" }),
  attachProductImages: () => cc.attachProductImages(1, ["https://example.com/a.png"]),
  createBlogPost: () =>
    cc.createBlogPost({
      blog_id: 1, author_id: 1, name: "x", seo_title: "x", seo_description: "x", url_handle: "x", content: "x", active: "no",
    }),
  updateBlogPost: () => cc.updateBlogPost(1, { name: "x" }),
};

test("the list above holds every shop-writing function", () => {
  const src = readFileSync("src/lib/cloudcart.ts", "utf8");
  const names = [...src.matchAll(/^export async function ((?:patch|create|update|delete|set|link|attach)\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(names.sort(), Object.keys(WRITES).sort());
});

for (const [name, write] of Object.entries(WRITES)) {
  test(`${name}: refuses in test mode, sends nothing`, async () => {
    switchAnswers = ["test"];
    await assert.rejects(write(), { name: "TestModeError", message: /„Проба“/ });
    assert.deepEqual(outside, []);
  });
  test(`${name}: works in live mode`, async () => {
    switchAnswers = ["live"];
    await write();
    assert.equal(outside.length, 1);
    assert.match(outside[0], /^(POST|PATCH) https:\/\/drinkbring\.com\/api\/v2\//);
  });
}

test("Buffer: refuses in test mode, works in live mode", async () => {
  switchAnswers = ["test"];
  await assert.rejects(createPost({ channelId: "c", text: "x" }), { name: "TestModeError" });
  assert.deepEqual(outside, []);
  switchAnswers = ["live"];
  await createPost({ channelId: "c", text: "x" });
  assert.deepEqual(outside, ["POST https://api.buffer.com"]);
});

test("a switch nobody has set means test mode", async () => {
  switchAnswers = ["missing"];
  await assert.rejects(cc.patchVariantPrice(1, 100), { name: "TestModeError" });
  assert.deepEqual(outside, []);
});

test("LIVE_MODE_LOCKED beats a live switch", async () => {
  process.env.LIVE_MODE_LOCKED = "true";
  switchAnswers = ["live"];
  await assert.rejects(cc.patchVariantPrice(1, 100), { name: "TestModeError" });
  assert.deepEqual(outside, []);
});

test("one database hiccup does not stop a live write", async () => {
  switchAnswers = ["hiccup", "live"];
  await cc.patchVariantPrice(1, 100);
  assert.equal(outside.length, 1);
});

test("a database that stays down writes nothing and says why", async () => {
  switchAnswers = ["broken"];
  await assert.rejects(cc.patchVariantPrice(1, 100), { name: "TestModeError", message: /Не успях да проверя/ });
  assert.deepEqual(outside, []);
});

test("reading the shop works in test mode", async () => {
  switchAnswers = ["test"];
  await cc.listProducts({});
  assert.equal(outside.length, 1);
});
