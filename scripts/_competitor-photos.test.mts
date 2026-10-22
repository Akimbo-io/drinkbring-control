/**
 * Competitor-shop photos as the FREE first source: lookup and ordering, with a
 * stubbed DB (no Supabase, no network).
 *
 * Run: npx tsx --test scripts/_competitor-photos.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  competitorPhotoCandidates,
  orderMatchedRows,
  orderNameRows,
  type CompetitorPhotoDb,
  type CompetitorPhotoRow,
} from "../src/lib/competitor-photos";
import { cornerRegionsClean, sourceFailureMessage } from "../src/lib/image-search";

const row = (image: string, name: string, scraped_at: string, match_confidence?: number, volume_ml = 700): CompetitorPhotoRow => ({
  image, name, volume_ml, scraped_at, match_confidence,
});

function stubDb(over: Partial<CompetitorPhotoDb> & { calls?: string[] } = {}): CompetitorPhotoDb & { calls: string[] } {
  const calls: string[] = over.calls ?? [];
  return {
    calls,
    resolveProductIds: over.resolveProductIds ?? (async () => { calls.push("resolve"); return []; }),
    rowsForProducts: over.rowsForProducts ?? (async () => { calls.push("rowsForProducts"); return []; }),
    rowsByName: over.rowsByName ?? (async (p, a) => { calls.push(`rowsByName:${p}:${a}`); return []; }),
  };
}

test("matched rows: best confidence first, then newest scrape; duplicates and empty images dropped", () => {
  const out = orderMatchedRows([
    row("https://a.example/old.jpg", "Chivas 18", "2026-09-01T00:00:00Z", 0.9),
    row("https://b.example/new.jpg", "Chivas 18", "2026-10-20T00:00:00Z", 0.9),
    row("https://c.example/best.jpg", "Chivas 18", "2026-08-01T00:00:00Z", 0.98),
    row("https://b.example/new.jpg", "Chivas 18", "2026-10-01T00:00:00Z", 0.7),
    { image: null, name: "x", volume_ml: 700, scraped_at: null },
  ]);
  assert.deepEqual(out, ["https://c.example/best.jpg", "https://b.example/new.jpg", "https://a.example/old.jpg"]);
});

test("name rows: the price matcher decides which rows are this product", () => {
  const ours = "Уиски Chivas Regal 18 years 700ml";
  const out = orderNameRows(ours, [
    row("https://s1.example/chivas18.jpg", "Уиски Chivas Regal 18 Years Old 700ml 40%", "2026-10-01T00:00:00Z"),
    row("https://s2.example/chivas12.jpg", "Уиски Chivas Regal 12 Years Old 700ml 40%", "2026-10-21T00:00:00Z"),
    row("https://s3.example/glenfiddich.jpg", "Уиски Glenfiddich 18 Years 700ml", "2026-10-21T00:00:00Z"),
  ]);
  assert.deepEqual(out, ["https://s1.example/chivas18.jpg"]);
});

test("gift set: only set rows sharing the name survive", () => {
  const ours = "Комплект уиски Four Roses Small Batch 700ml + 2 чаши";
  const out = orderNameRows(ours, [
    row("https://s1.example/fr-plain.jpg", "Уиски Four Roses Small Batch 700ml", "2026-10-21T00:00:00Z"),
    row("https://s2.example/fr-set.jpg", "Four Roses Small Batch 0.7L + 2 чаши подаръчен комплект", "2026-10-10T00:00:00Z"),
    row("https://s3.example/jd-set.jpg", "Jack Daniel's 700ml + 2 чаши", "2026-10-10T00:00:00Z"),
  ]);
  assert.deepEqual(out, ["https://s2.example/fr-set.jpg"]);
});

test("product-matched photos come before name-matched ones, deduped", async () => {
  const db = stubDb({
    resolveProductIds: async ({ cloudcartId }) => (cloudcartId === 555 ? [42] : []),
    rowsForProducts: async (ids) => {
      assert.deepEqual(ids, [42]);
      return [row("https://m.example/matched.jpg", "Chivas Regal 18", "2026-10-01T00:00:00Z", 0.95)];
    },
    rowsByName: async (primary) => {
      assert.equal(primary, "chivas");
      return [
        row("https://n.example/byname.jpg", "Chivas Regal 18 Years Old 700ml", "2026-10-21T00:00:00Z"),
        row("https://m.example/matched.jpg", "Chivas Regal 18 Years Old 700ml", "2026-10-21T00:00:00Z"),
      ];
    },
  });
  const r = await competitorPhotoCandidates({ name: "Уиски Chivas Regal 18 years 700ml", productId: 555 }, db);
  assert.equal(r.status, "ok");
  assert.deepEqual(r.candidates, ["https://m.example/matched.jpg", "https://n.example/byname.jpg"]);
});

test("no DB → skipped; DB error → error with reason, never a throw", async () => {
  const none = await competitorPhotoCandidates({ name: "Chivas Regal 18" }, null);
  assert.equal(none.status, "skipped");
  const broken = stubDb({ resolveProductIds: async () => { throw new Error("connect ECONNREFUSED"); } });
  const r = await competitorPhotoCandidates({ name: "Chivas Regal 18", productId: 1 }, broken);
  assert.equal(r.status, "error");
  assert.deepEqual(r.candidates, []);
  assert.match(r.detail ?? "", /ECONNREFUSED/);
});

test("the failure message says whether competitor photos were tried", () => {
  const tried = sourceFailureMessage("gate_rejected", undefined, { engine: "competitor", status: "ok", candidates: ["a", "b"] });
  assert.match(tried, /2 снимки от конкурентите/);
  const none = sourceFailureMessage("search_blocked_no_serpapi", undefined, { engine: "competitor", status: "ok", candidates: [] });
  assert.match(none, /При конкурентите също няма/);
  const down = sourceFailureMessage("no_results", undefined, { engine: "competitor", status: "error", candidates: [] });
  assert.match(down, /не бяха достъпни/);
});

test("corner check: a logo in one corner fails, a clean white shot passes", () => {
  const w = 200, h = 200;
  const img = new Uint8ClampedArray(w * h * 4).fill(255);
  // bottle in the middle
  for (let y = 40; y < 180; y++) for (let x = 80; x < 120; x++) {
    const i = (y * w + x) * 4; img[i] = 60; img[i + 1] = 30; img[i + 2] = 10;
  }
  assert.equal(cornerRegionsClean(img, w, h), true);
  // a small shop logo a few px INSIDE the top-right corner (the corner pixel stays white)
  for (let y = 6; y < 22; y++) for (let x = w - 26; x < w - 6; x++) {
    const i = (y * w + x) * 4; img[i] = 200; img[i + 1] = 0; img[i + 2] = 0;
  }
  assert.equal(cornerRegionsClean(img, w, h), false);
});

test("search: competitor photo with a corner logo falls through to the next one", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { findProductSourceImageDetailed } = await import("../src/lib/image-search");
  const png = (logo: boolean) => {
    const c = createCanvas(600, 600);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 600, 600);
    g.fillStyle = "#5a2a0a";
    g.fillRect(250, 100, 100, 420);
    if (logo) {
      g.fillStyle = "#d00";
      g.fillRect(600 - 70, 15, 50, 40);
    }
    return c.toBuffer("image/png");
  };
  const imgs: Record<string, Buffer> = {
    "https://shop-a.example/chivas-18-logo.png": png(true),
    "https://shop-b.example/chivas-18-clean.png": png(false),
  };
  const realFetch = globalThis.fetch;
  const realKey = process.env.OPENAI_API_KEY;
  const realAnthropic = process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY; // no photo check at all → falls open
  globalThis.fetch = (async (input: unknown) => {
    const u = String(input);
    const b = imgs[u];
    if (b) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "image/png" },
        arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
      };
    }
    return { ok: false, status: 403, text: async () => "" }; // every web engine blocked
  }) as unknown as typeof fetch;
  try {
    const r = await findProductSourceImageDetailed("Уиски Chivas Regal 18 years 700ml", "Уиски", {
      firstSource: async () => ({ engine: "competitor", status: "ok", candidates: Object.keys(imgs) }),
    });
    assert.equal(r.url, "https://shop-b.example/chivas-18-clean.png");
    assert.equal(r.engines[0].engine, "competitor");
  } finally {
    globalThis.fetch = realFetch;
    if (realKey) process.env.OPENAI_API_KEY = realKey;
    if (realAnthropic) process.env.ANTHROPIC_API_KEY = realAnthropic;
  }
});
