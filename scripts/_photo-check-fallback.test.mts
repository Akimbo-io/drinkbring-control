/**
 * Photo check provider fallback: OpenAI first, Claude when OpenAI fails for an
 * account/HTTP reason (out of credit = 429 insufficient_quota), Claude directly
 * when only ANTHROPIC_API_KEY is set. Every network call is stubbed: no real
 * (paid) API request is made.
 *
 * Run: npx tsx --test scripts/_photo-check-fallback.test.mts
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  askVisionYesNo,
  describeVisionFailures,
  resetVisionCheckState,
  visionCheckConfigured,
} from "../src/lib/vision-check";
import { findProductSourceImageDetailed } from "../src/lib/image-search";

type Reply = { status: number; body?: string; answer?: string };

/** A clean 1200x1600 "bottle" PNG (big on purpose: Claude must get it downscaled). */
function bottlePng(): Buffer {
  const c = createCanvas(1200, 1600);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1200, 1600);
  g.fillStyle = "#5a2a0a";
  g.fillRect(500, 200, 200, 1200);
  return c.toBuffer("image/png");
}
const PNG = bottlePng();
const CANDIDATE = "https://shop-b.example/le-petit-balthazar-viognier.png";

type Calls = { openai: number; claude: number; claudeBodies: Record<string, unknown>[]; other: string[] };

function stubFetch(openai: Reply | null, claude: Reply | null, calls: Calls) {
  return (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("api.openai.com")) {
      calls.openai += 1;
      if (!openai) throw new TypeError("fetch failed");
      return {
        ok: openai.status === 200,
        status: openai.status,
        text: async () => openai.body ?? "",
        json: async () => ({ choices: [{ message: { content: openai.answer ?? "yes" } }] }),
      };
    }
    if (url.includes("api.anthropic.com")) {
      calls.claude += 1;
      calls.claudeBodies.push(JSON.parse(init?.body ?? "{}"));
      if (!claude) throw new TypeError("fetch failed");
      return {
        ok: claude.status === 200,
        status: claude.status,
        text: async () => claude.body ?? "",
        json: async () => ({ content: [{ type: "text", text: claude.answer ?? "yes" }], stop_reason: "end_turn" }),
      };
    }
    if (url === CANDIDATE) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "image/png" },
        arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength),
      };
    }
    calls.other.push(url);
    return { ok: false, status: 403, text: async () => "" }; // every web engine blocked
  }) as unknown as typeof fetch;
}

const ENV_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "PHOTO_CHECK_MODEL", "SERPAPI_API_KEY"] as const;

async function withEnv<T>(
  env: { openai?: string; anthropic?: string },
  openai: Reply | null,
  claude: Reply | null,
  fn: (calls: Calls) => Promise<T>,
): Promise<T> {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  for (const k of ENV_KEYS) delete process.env[k];
  if (env.openai) process.env.OPENAI_API_KEY = env.openai;
  if (env.anthropic) process.env.ANTHROPIC_API_KEY = env.anthropic;
  const calls: Calls = { openai: 0, claude: 0, claudeBodies: [], other: [] };
  globalThis.fetch = stubFetch(openai, claude, calls);
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const ask = () => askVisionYesNo({ prompt: "Is this a bottle?", buf: PNG, contentType: "image/png", label: "test" });
const QUOTA_429 = { status: 429, body: '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}' };

beforeEach(() => resetVisionCheckState());

test("OpenAI 429 (no credit) then Claude 'yes' => true", async () => {
  await withEnv({ openai: "sk-a", anthropic: "ant-a" }, QUOTA_429, { status: 200, answer: "Yes" }, async (calls) => {
    const r = await ask();
    assert.equal(r.verdict, true);
    assert.equal(r.provider, "claude");
    assert.equal(calls.openai, 1);
    assert.equal(calls.claude, 1);

    const body = calls.claudeBodies[0] as {
      model: string;
      max_tokens: number;
      messages: Array<{ role: string; content: Array<{ type: string; source?: { media_type: string; data: string } }> }>;
    };
    assert.equal(body.model, "claude-haiku-4-5");
    assert.ok(body.max_tokens <= 16, "small max_tokens");
    for (const banned of ["temperature", "top_p", "thinking", "budget_tokens"]) assert.ok(!(banned in body), banned);
    assert.equal(body.messages.length, 1, "no assistant prefill");
    assert.equal(body.messages[0].role, "user");
    const [img, txt] = body.messages[0].content;
    assert.equal(img.type, "image");
    assert.equal(txt.type, "text");
    const decoded = await loadImage(Buffer.from(img.source!.data, "base64"));
    assert.ok(Math.max(decoded.width, decoded.height) <= 512, "image downscaled to ~512px");
  });
});

test("OpenAI 429 is remembered: later checks go straight to Claude", async () => {
  await withEnv({ openai: "sk-b", anthropic: "ant-b" }, QUOTA_429, { status: 200, answer: "no" }, async (calls) => {
    assert.equal((await ask()).verdict, false);
    assert.equal((await ask()).verdict, false);
    assert.equal((await ask()).verdict, false);
    assert.equal(calls.openai, 1, "OpenAI called once, then skipped");
    assert.equal(calls.claude, 3);
  });
});

test("OpenAI network error falls back to Claude too", async () => {
  await withEnv({ openai: "sk-c", anthropic: "ant-c" }, null, { status: 200, answer: "yes" }, async (calls) => {
    assert.equal((await ask()).verdict, true);
    assert.equal(calls.claude, 1);
  });
});

test("both providers fail => null, and the reason names both", async () => {
  await withEnv(
    { openai: "sk-d", anthropic: "ant-d" },
    QUOTA_429,
    { status: 400, body: '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}' },
    async () => {
      const r = await ask();
      assert.equal(r.verdict, null);
      assert.equal(r.answered, false);
      const why = describeVisionFailures(r.failures);
      assert.match(why, /OpenAI няма кредит/);
      assert.match(why, /Claude няма кредит/);
    },
  );
});

test("no keys => null, no network call", async () => {
  await withEnv({}, { status: 200, answer: "yes" }, { status: 200, answer: "yes" }, async (calls) => {
    assert.equal(await visionCheckConfigured(), false);
    const r = await ask();
    assert.equal(r.verdict, null);
    assert.equal(calls.openai + calls.claude, 0);
  });
});

test("only ANTHROPIC_API_KEY => Claude directly", async () => {
  await withEnv({ anthropic: "ant-e" }, { status: 200, answer: "no" }, { status: 200, answer: "yes" }, async (calls) => {
    assert.equal(await visionCheckConfigured(), true);
    assert.equal((await ask()).verdict, true);
    assert.equal(calls.openai, 0);
    assert.equal(calls.claude, 1);
  });
});

test("OpenAI answers normally => Claude is not called", async () => {
  await withEnv({ openai: "sk-f", anthropic: "ant-f" }, { status: 200, answer: "no" }, { status: 200, answer: "yes" }, async (calls) => {
    assert.equal((await ask()).verdict, false);
    assert.equal(calls.claude, 0);
  });
});

test("PHOTO_CHECK_MODEL overrides the Claude model", async () => {
  await withEnv({ anthropic: "ant-g" }, null, { status: 200, answer: "yes" }, async (calls) => {
    process.env.PHOTO_CHECK_MODEL = "claude-sonnet-5-5";
    await ask();
    assert.equal((calls.claudeBodies[0] as { model: string }).model, "claude-sonnet-5-5");
  });
});

// ---- end to end through the photo search ----

const search = () =>
  findProductSourceImageDetailed("Le Petit Balthazar Viognier", "Френско бяло вино", {
    firstSource: async () => ({ engine: "competitor", status: "ok", candidates: [CANDIDATE] }),
  });

test("search: OpenAI out of credit, Claude approves => photo is returned", async () => {
  await withEnv({ openai: "sk-h", anthropic: "ant-h" }, QUOTA_429, { status: 200, answer: "yes" }, async () => {
    const r = await search();
    assert.equal(r.url, CANDIDATE);
  });
});

test("search: both providers fail => no photo, gate_unavailable, message names the providers", async () => {
  await withEnv({ openai: "sk-i", anthropic: "ant-i" }, QUOTA_429, { status: 529, body: "overloaded" }, async () => {
    const r = await search();
    assert.equal(r.url, null);
    assert.equal(r.reason, "gate_unavailable");
    assert.match(r.message ?? "", /Проверката на снимките не отговаря: OpenAI няма кредит/);
    assert.match(r.message ?? "", /Claude е недостъпен/);
  });
});

test("search: only OpenAI keyed and out of credit => message says Claude is not set up", async () => {
  await withEnv({ openai: "sk-j" }, QUOTA_429, null, async () => {
    const r = await search();
    assert.equal(r.url, null);
    assert.equal(r.reason, "gate_unavailable");
    assert.match(r.message ?? "", /OpenAI няма кредит, Claude не е настроен/);
  });
});

test("search: no keys at all => falls open to the first photo (unchanged)", async () => {
  await withEnv({}, null, null, async (calls) => {
    const r = await search();
    assert.equal(r.url, CANDIDATE);
    assert.equal(calls.openai + calls.claude, 0);
  });
});
