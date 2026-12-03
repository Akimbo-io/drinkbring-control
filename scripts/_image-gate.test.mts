/**
 * The relevance gate must never fall open while it is CONFIGURED.
 *
 * A revoked OPENAI_API_KEY answers 401, so every isProductPhoto verdict came
 * back `null` and findProductSourceImage handed the caller the first thing image
 * search returned — which is how an aerial photo of a château was rendered as a
 * wine bottle in the catalog review modal.
 *
 * Run: npx tsx --test scripts/_image-gate.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { findProductSourceImage } from "../src/lib/image-search";

// Named after the product: since 22 Oct (ec39560) Bing hits that never mention a
// product word are dropped as a throttled, off-topic grid before the gate runs.
const CANDIDATE = "https://example.com/le-petit-balthazar-viognier.png";

/** A real, decodable PNG: a dark bottle on white. Magic bytes over zeros used to
 *  be enough, but candidates are now decoded (loadImage), and a fake PNG crashes
 *  the native decoder (segfault), taking the whole test file down with it. */
function pngBytes(): ArrayBuffer {
  const c = createCanvas(600, 900);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 600, 900);
  ctx.fillStyle = "#20402a";
  ctx.fillRect(250, 120, 100, 660);
  const b = c.toBuffer("image/png");
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

/** Stub the whole network: DuckDuckGo dead, Bing returns one hit, the candidate
 *  is a real image, and OpenAI answers with `openai` (a status or a yes/no). */
function stubFetch(openai: { status: number; answer?: string }) {
  const bingHtml = `<div m="{&quot;murl&quot;:&quot;${CANDIDATE}&quot;}"></div>`;
  return async (input: unknown) => {
    const url = String(input);
    if (url.includes("duckduckgo.com")) return { ok: false, status: 403 };
    if (url.includes("bing.com/images")) return { ok: true, status: 200, text: async () => bingHtml };
    if (url.includes("api.openai.com")) {
      return {
        ok: openai.status === 200,
        status: openai.status,
        text: async () => `{"error":{"message":"Incorrect API key provided"}}`,
        json: async () => ({ choices: [{ message: { content: openai.answer ?? "yes" } }] }),
      };
    }
    // the candidate image itself
    return {
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => pngBytes(),
    };
  };
}

async function findWith(env: { openaiKey?: string }, openai: { status: number; answer?: string }) {
  const realFetch = globalThis.fetch;
  const realKey = process.env.OPENAI_API_KEY;
  const realSerp = process.env.SERPAPI_API_KEY;
  const realAnthropic = process.env.ANTHROPIC_API_KEY;
  delete process.env.SERPAPI_API_KEY; // keep the paid engine out of the test
  delete process.env.ANTHROPIC_API_KEY; // OpenAI-only gate here; the Claude fallback has its own test
  if (env.openaiKey) process.env.OPENAI_API_KEY = env.openaiKey;
  else delete process.env.OPENAI_API_KEY;
  globalThis.fetch = stubFetch(openai) as unknown as typeof fetch;
  try {
    return await findProductSourceImage("Le Petit Balthazar Viognier", "Френско бяло вино");
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = realKey;
    if (realSerp !== undefined) process.env.SERPAPI_API_KEY = realSerp;
    if (realAnthropic !== undefined) process.env.ANTHROPIC_API_KEY = realAnthropic;
  }
}

test("a configured gate that errors (revoked key → 401) refuses instead of falling open", async () => {
  assert.equal(await findWith({ openaiKey: "sk-dead" }, { status: 401 }), null);
});

test("a configured gate that rejects the candidate refuses", async () => {
  assert.equal(await findWith({ openaiKey: "sk-live" }, { status: 200, answer: "no" }), null);
});

test("a configured gate that approves the candidate returns it", async () => {
  assert.equal(await findWith({ openaiKey: "sk-live" }, { status: 200, answer: "yes" }), CANDIDATE);
});

test("with NO gate configured the old fall-open behaviour is preserved", async () => {
  assert.equal(await findWith({}, { status: 401 }), CANDIDATE);
});
