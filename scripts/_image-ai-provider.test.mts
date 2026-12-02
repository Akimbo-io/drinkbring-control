/**
 * AI image provider switch (kie.ai default, OpenAI opt-in per area), the kie
 * reference list, the plain-Bulgarian image errors, the async blog image job
 * (token, browser driver) and the blog-cover-heal state (in-flight jobs,
 * backoff). No network, no AI calls.
 *
 *   npx tsx --test scripts/_image-ai-provider.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageAiProvider } from "../src/lib/image-ai-provider";
import { catalogAiProvider } from "../src/lib/catalog-ai-provider";
import { imageErrorBg } from "../src/lib/image-error";
import { kieFiles } from "../src/lib/social-image";
import {
  COVER_HEAL_COOLDOWN_MS,
  COVER_HEAL_WINDOW_MS,
  coverHealBlocked,
  failuresFromCronRuns,
  inflightJobs,
  pickHealCandidate,
} from "../src/lib/cover-heal-backoff";
import { decodeBlogJob, encodeBlogJob, type BlogJob } from "../src/lib/blog-image-job";
import { runAsyncScene, SCENE_CEILING_MESSAGE } from "../src/lib/scene-poll";
import { runBlogImages, BlogImageError, BLOG_IMAGE_CEILING_MESSAGE } from "../src/lib/blog-image-client";

/* ── provider switch ─────────────────────────────────────────────────────── */

test("every area defaults to kie (no OpenAI attempt)", () => {
  for (const area of ["catalog", "blog", "social"] as const) {
    assert.equal(imageAiProvider(area, {}), "kie", area);
    assert.equal(imageAiProvider(area, { IMAGE_AI_PROVIDER: "" }), "kie", area);
    assert.equal(imageAiProvider(area, { IMAGE_AI_PROVIDER: "dall-e" }), "kie", area);
  }
});

test("IMAGE_AI_PROVIDER=openai switches every area", () => {
  const env = { IMAGE_AI_PROVIDER: " OpenAI " };
  assert.equal(imageAiProvider("catalog", env), "openai");
  assert.equal(imageAiProvider("blog", env), "openai");
  assert.equal(imageAiProvider("social", env), "openai");
});

test("an area's own variable wins over the global one, both ways", () => {
  assert.equal(imageAiProvider("blog", { IMAGE_AI_PROVIDER: "openai", BLOG_AI_PROVIDER: "kie" }), "kie");
  assert.equal(imageAiProvider("social", { IMAGE_AI_PROVIDER: "openai", BLOG_AI_PROVIDER: "kie" }), "openai");
  assert.equal(imageAiProvider("social", { SOCIAL_AI_PROVIDER: "openai" }), "openai");
  assert.equal(imageAiProvider("blog", { SOCIAL_AI_PROVIDER: "openai" }), "kie");
  // An unrecognised area value falls through to the global switch, not to openai.
  assert.equal(imageAiProvider("blog", { BLOG_AI_PROVIDER: "x", IMAGE_AI_PROVIDER: "openai" }), "openai");
  assert.equal(imageAiProvider("blog", { BLOG_AI_PROVIDER: "x" }), "kie");
});

test("CATALOG_AI_PROVIDER keeps working (backwards compatible)", () => {
  assert.equal(catalogAiProvider({}), "kie");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "openai" }), "openai");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "kie", IMAGE_AI_PROVIDER: "openai" }), "kie");
  assert.equal(catalogAiProvider({ IMAGE_AI_PROVIDER: "openai" }), "openai");
  assert.equal(imageAiProvider("blog", { CATALOG_AI_PROVIDER: "openai" }), "kie");
});

/* ── kie reference photos ────────────────────────────────────────────────── */

test("kieFiles merges, dedupes and caps the references at 4", () => {
  assert.deepEqual(kieFiles({}), []);
  assert.deepEqual(kieFiles({ refImageUrl: "a" }), ["a"]);
  assert.deepEqual(kieFiles({ refImageUrls: ["a", "b"], refImageUrl: "a" }), ["a", "b"]);
  assert.deepEqual(kieFiles({ refImageUrls: ["a", "", "b", "c", "d", "e"] }), ["a", "b", "c", "d"]);
});

/* ── Bulgarian errors ────────────────────────────────────────────────────── */

test("image errors become plain Bulgarian, keeping the raw reason", () => {
  const cases: Array<[string, RegExp]> = [
    ["kie generation timed out", /не върна снимката навреме/],
    ["kie generation timed out (retry: kie generation timed out)", /навреме/],
    ["kie submit rejected (HTTP 200, code 402: Credits insufficient)", /kie\.ai няма кредит/],
    ["gpt-image-2 429: You have no credits remaining", /OpenAI няма кредит/],
    ["OpenAI 429: You exceeded your current quota", /OpenAI няма кредит/],
    ["kie generation failed: Image fetch failed", /не успя да отвори снимката/],
    ["kie submit rejected (HTTP 200, code 455: server busy, queue 31)", /претоварен/],
    ["kie generation failed", /kie\.ai не успя да направи снимката/],
    ["KIE_API_KEY not configured", /не е настроено/],
    ["Storage upload failed: boom", /не успях да я запиша/],
    ["something odd", /Снимката не се получи/],
  ];
  for (const [raw, re] of cases) {
    const out = imageErrorBg(raw);
    assert.match(out, re, raw);
    assert.match(out, /[А-Яа-я]/, "must contain Cyrillic so the UI shows it as is");
    assert.ok(out.includes(`[${raw}]`), `keeps the raw reason: ${raw}`);
  }
  // Already Bulgarian: untouched. Empty: still a sentence, no empty brackets.
  assert.equal(imageErrorBg("статията не е намерена"), "статията не е намерена");
  assert.equal(imageErrorBg(""), "Снимката не се получи. Пробвай пак след малко.");
});

/* ── blog-cover-heal backoff ─────────────────────────────────────────────── */

const H = 60 * 60_000;

test("a draft with no failures is healed; a fresh failure waits an hour", () => {
  const now = 100 * H;
  assert.equal(coverHealBlocked([], now), false);
  assert.equal(coverHealBlocked([now - 15 * 60_000], now), true);
  assert.equal(coverHealBlocked([now - COVER_HEAL_COOLDOWN_MS + 1], now), true);
  assert.equal(coverHealBlocked([now - COVER_HEAL_COOLDOWN_MS], now), false);
});

test("at most 3 failed tries per 24h, then it waits for the window to roll", () => {
  const now = 100 * H;
  const three = [now - 20 * H, now - 10 * H, now - 2 * H];
  assert.equal(coverHealBlocked(three.slice(0, 2), now), false);
  assert.equal(coverHealBlocked(three, now), true);
  // Oldest one leaves the 24h window: allowed again.
  const later = now + 4 * H + 1;
  assert.equal(coverHealBlocked(three, later), false);
  // Failures older than the window don't count at all.
  assert.equal(coverHealBlocked([now - COVER_HEAL_WINDOW_MS - 1, now - COVER_HEAL_WINDOW_MS - 2, now - 30 * H], now), false);
});

test("a cron firing every 15 min tries a permanently failing draft at most 3 times a day", () => {
  const fails: number[] = [];
  let attempts = 0;
  for (let t = 0; t < 24 * H; t += 15 * 60_000) {
    if (!coverHealBlocked(fails, t)) {
      attempts += 1;
      fails.push(t); // it fails again
    }
  }
  assert.equal(attempts, 3);
});

test("a draft in backoff is skipped and the next one gets the turn", () => {
  const now = 100 * H;
  const drafts = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const failures = [
    { postId: 1, at: now - 10 * 60_000 },
    { postId: 2, at: now - 30 * 60_000 },
  ];
  assert.deepEqual(pickHealCandidate(drafts, failures, now), { pick: { id: 3 }, waiting: 2 });
  assert.deepEqual(pickHealCandidate(drafts.slice(0, 2), failures, now), { pick: null, waiting: 2 });
  assert.deepEqual(pickHealCandidate(drafts, [], now), { pick: { id: 1 }, waiting: 0 });
  assert.deepEqual(pickHealCandidate([], failures, now), { pick: null, waiting: 0 });
});

test("failures are read from the cron_runs heal rows", () => {
  const rows = [
    { started_at: "2026-10-28T10:00:00Z", healed: { id: 42, ok: false, error: "x" } },
    { started_at: "2026-10-28T10:15:00Z", healed: { id: 42, ok: true } },
    { started_at: "2026-10-28T10:30:00Z", healed: { id: 5, ok: true, pending: true, job: "j" } },
    { started_at: "2026-10-28T10:45:00Z", healed: { id: "7", ok: false } },
    { started_at: "garbage", healed: { id: 9, ok: false } },
    { started_at: "2026-10-28T11:00:00Z", healed: null },
  ];
  assert.deepEqual(failuresFromCronRuns(rows), [
    { postId: 42, at: Date.parse("2026-10-28T10:00:00Z") },
    { postId: 7, at: Date.parse("2026-10-28T10:45:00Z") },
  ]);
});

test("in-flight jobs: only drafts whose LATEST heal row is pending", () => {
  const rows = [
    // newest first, as the query orders them; order must not matter
    { started_at: "2026-10-28T11:00:00Z", healed: { id: 1, ok: true, pending: true, job: "job-1b" } },
    { started_at: "2026-10-28T10:45:00Z", healed: { id: 1, ok: true, pending: true, job: "job-1a" } },
    { started_at: "2026-10-28T11:00:00Z", healed: { id: 2, ok: true, imagesOk: 2 } },
    { started_at: "2026-10-28T10:30:00Z", healed: { id: 2, ok: true, pending: true, job: "job-2" } },
    { started_at: "2026-10-28T10:30:00Z", healed: { id: 3, ok: false, error: "x" } },
    { started_at: "2026-10-28T10:15:00Z", healed: { id: 3, ok: true, pending: true, job: "job-3" } },
    { started_at: "2026-10-28T10:00:00Z", healed: { id: 4, ok: true, pending: true, job: "" } },
  ];
  assert.deepEqual([...inflightJobs(rows)], [[1, "job-1b"]]);
  assert.deepEqual([...inflightJobs([...rows].reverse())], [[1, "job-1b"]]);
});

/* ── blog job token ──────────────────────────────────────────────────────── */

test("blog job token round-trips and rejects junk", () => {
  const job: BlogJob = { p: 12, h: "task-h", c: "task-c", r: 1, n: 3, t: 1_700_000_000_000, x: 0 };
  assert.deepEqual(decodeBlogJob(encodeBlogJob(job)), job);
  assert.deepEqual(decodeBlogJob(encodeBlogJob({ ...job, c: "" })), { ...job, c: "" });
  assert.equal(decodeBlogJob(""), null);
  assert.equal(decodeBlogJob("not-base64-json"), null);
  assert.equal(decodeBlogJob(Buffer.from(JSON.stringify({ p: 1 })).toString("base64url")), null);
  assert.equal(decodeBlogJob(Buffer.from(JSON.stringify({ ...job, h: "" })).toString("base64url")), null);
});

/* ── async drivers ───────────────────────────────────────────────────────── */

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

test("scene driver: custom ceiling message, default unchanged, follows a replacement taskId", async () => {
  const c1 = fakeClock();
  await assert.rejects(
    runAsyncScene({ submit: async () => ({ taskId: "a" }), poll: async () => ({ status: "pending" }), ...c1, ceilingMessage: "X" }),
    /^Error: X$/,
  );
  const c2 = fakeClock();
  await assert.rejects(
    runAsyncScene({ submit: async () => ({ taskId: "a" }), poll: async () => ({ status: "pending" }), ...c2 }),
    (e: Error) => e.message === SCENE_CEILING_MESSAGE,
  );
  const seen: string[] = [];
  const c3 = fakeClock();
  const r = await runAsyncScene({
    submit: async () => ({ taskId: "a" }),
    poll: async (id) => {
      seen.push(id);
      if (seen.length === 1) return { status: "pending", taskId: "b" };
      if (seen.length === 2) return { status: "pending" };
      return { status: "ready", url: "u" };
    },
    ...c3,
  });
  assert.equal(r.url, "u");
  assert.deepEqual(seen, ["a", "b", "b"]);
});

type Call = { body: Record<string, unknown> };
function fakeFetch(answers: Array<{ status: number; json?: unknown; text?: string }>) {
  const calls: Call[] = [];
  const f = (async (_url: unknown, init?: RequestInit) => {
    calls.push({ body: JSON.parse(String(init?.body ?? "{}")) });
    const a = answers.shift();
    if (!a) throw new Error("unexpected extra request");
    return new Response(a.text ?? JSON.stringify(a.json), { status: a.status });
  }) as typeof fetch;
  return { f, calls };
}

test("blog images: submit, poll pending (token refresh), then ready", async () => {
  const { f, calls } = fakeFetch([
    { status: 200, json: { ok: true, status: "submitted", job: "J1" } },
    { status: 200, json: { ok: true, status: "pending", job: "J2" } },
    { status: 504, text: "<html>gateway timeout</html>" }, // blip: retried
    { status: 200, json: { ok: true, status: "ready", hero_url: "H", thumbnail_url: "C" } },
  ]);
  const r = await runBlogImages(7, { fetch: f, ...fakeClock() });
  assert.deepEqual(r, { heroUrl: "H", thumbnailUrl: "C" });
  assert.deepEqual(calls.map((c) => c.body), [
    { mode: "submit" },
    { mode: "poll", job: "J1" },
    { mode: "poll", job: "J2" },
    { mode: "poll", job: "J2" },
  ]);
});

test("blog images: OpenAI mode finishes in submit, no poll request", async () => {
  const { f, calls } = fakeFetch([{ status: 200, json: { ok: true, status: "ready", hero_url: "H", thumbnail_url: "C" } }]);
  assert.deepEqual(await runBlogImages(7, { fetch: f, ...fakeClock() }), { heroUrl: "H", thumbnailUrl: "C" });
  assert.equal(calls.length, 1);
});

test("blog images: no credits (402) and a real failure surface the server's Bulgarian reason", async () => {
  const a = fakeFetch([{ status: 402, json: { ok: false, error: "Няма достатъчно средства" } }]);
  await assert.rejects(runBlogImages(7, { fetch: a.f, ...fakeClock() }), (e: unknown) => {
    assert.ok(e instanceof BlogImageError);
    assert.equal(e.status, 402);
    assert.equal(e.message, "Няма достатъчно средства");
    return true;
  });
  const b = fakeFetch([
    { status: 200, json: { ok: true, status: "submitted", job: "J1" } },
    { status: 502, json: { ok: false, error: "kie.ai няма кредит. [x]" } },
  ]);
  await assert.rejects(runBlogImages(7, { fetch: b.f, ...fakeClock() }), /kie\.ai няма кредит/);
  assert.equal(b.calls.length, 2, "a server failure is final, not retried");
});

test("blog images: the 10-minute ceiling ends with a Bulgarian message", async () => {
  const answers = [{ status: 200, json: { ok: true, status: "submitted", job: "J" } }];
  for (let i = 0; i < 200; i++) answers.push({ status: 200, json: { ok: true, status: "pending", job: "J" } });
  const { f } = fakeFetch(answers);
  await assert.rejects(runBlogImages(7, { fetch: f, ...fakeClock() }), (e: Error) => e.message === BLOG_IMAGE_CEILING_MESSAGE);
});
