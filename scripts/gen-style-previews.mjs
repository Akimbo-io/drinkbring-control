#!/usr/bin/env node
/**
 * Generate the real 9:16 preview frames for the Video Studio style picker.
 *
 * One kie.ai GPT Image 2 call per style, using the EXACT `suffix` from
 * tools/content-studio/pipeline/styles.json (the same grade the video pipeline
 * appends to every image prompt), so the tiles honestly show what each style
 * renders. Output: public/studio/styles/<id>.jpg (via ffmpeg for size).
 *
 * Requires KIE_API_KEY (read from ../.env automatically) and ffmpeg on PATH.
 * Idempotent: existing jpgs are skipped; pass --force to re-render (re-spends
 * ~4 image credits). Run: node scripts/gen-style-previews.mjs [--force]
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = resolve(ROOT, "public", "studio", "styles");
const FORCE = process.argv.includes("--force");

// --- env -------------------------------------------------------------------
for (const f of [".env", ".env.local"]) {
  const p = resolve(ROOT, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}
const KIE = process.env.KIE_API_KEY;
if (!KIE) {
  console.error("KIE_API_KEY missing (checked env, .env, .env.local)");
  process.exit(1);
}

// --- the four styles: shared suffix + a representative brandless scene ------
// Scenes are anonymous (no labels/brands) — these are style demos, not ads.
const styles = JSON.parse(
  readFileSync(resolve(ROOT, "tools/content-studio/pipeline/styles.json"), "utf-8"),
);
delete styles._comment;

const NO_TEXT =
  " Absolutely no text, no letters, no words, no captions, no logos, no watermark anywhere in the image.";

const SCENES = {
  drops:
    "An ice-cold anonymous glass bottle of premium spirit with no label, standing on wet black slate, covered in condensation droplets, cracked ice scattered around it, one ice cube splashing into a lowball glass of amber liquid beside it.",
  min:
    "A single elegant dark-glass bottle with no label, centered on a seamless warm ivory backdrop, one soft shadow, a single empty crystal glass beside it, nothing else.",
  story:
    "A premium anonymous whisky bottle with no label on a dark wooden bar top beside a crystal tumbler of amber spirit, warm candlelight and golden bokeh in the background.",
  cocktail:
    "A bartender's hands garnishing a finished amber cocktail in a coupe glass with an orange twist, jigger, bar spoon and fresh citrus on the bar counter.",
  fresh:
    "A hand dropping a large clear ice cube into a short glass of amber spirit, splash frozen mid-air, deep black backdrop, one hard rim light, anonymous bottle with no label blurred behind.",
};

// --- kie.ai GPT Image 2 (unified jobs API) ----------------------------------
async function createTask(prompt) {
  const res = await fetch("https://api.kie.ai/api/v1/jobs/createTask", {
    method: "POST",
    headers: { Authorization: `Bearer ${KIE}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-image-2-text-to-image",
      input: { prompt, aspect_ratio: "9:16", resolution: "1K" },
    }),
  });
  const data = await res.json();
  if (!res.ok || data.code !== 200 || !data.data?.taskId) {
    throw new Error(`createTask failed: HTTP ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data.data.taskId;
}

async function pollTask(taskId) {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const res = await fetch(
      `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
      { headers: { Authorization: `Bearer ${KIE}` } },
    );
    const data = await res.json();
    const t = data.data ?? {};
    if (t.state === "success") {
      const result = typeof t.resultJson === "string" ? JSON.parse(t.resultJson) : t.resultJson;
      const url = result?.resultUrls?.[0] ?? result?.result_urls?.[0];
      if (!url) throw new Error(`success but no result URL: ${JSON.stringify(t).slice(0, 300)}`);
      return url;
    }
    if (t.state === "fail") {
      throw new Error(`task failed: ${t.failCode ?? ""} ${t.failMsg ?? ""}`);
    }
    // waiting / queuing / generating → keep polling
  }
  throw new Error("timeout after 5 minutes");
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const ids = Object.keys(SCENES);
  let spent = 0;

  for (const id of ids) {
    const jpg = resolve(OUT_DIR, `${id}.jpg`);
    if (existsSync(jpg) && !FORCE) {
      console.log(`= ${id}.jpg exists, skipping (use --force to re-render)`);
      continue;
    }
    if (!styles[id]) throw new Error(`style "${id}" missing from styles.json`);
    const prompt = SCENES[id] + styles[id].suffix + NO_TEXT;
    console.log(`> ${id}: creating GPT Image 2 task…`);
    const taskId = await createTask(prompt);
    console.log(`  taskId ${taskId}, polling…`);
    const url = await pollTask(taskId);
    spent++;
    const raw = resolve(OUT_DIR, `${id}.raw`);
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    writeFileSync(raw, buf);
    // Re-encode to a lean jpg (the raw PNGs are ~1.5MB; tiles are ~150px wide).
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-vf", "scale=540:-2", "-q:v", "4", jpg]);
    unlinkSync(raw);
    console.log(`  saved public/studio/styles/${id}.jpg`);
  }
  console.log(`Done. ${spent} image(s) generated, ${ids.length - spent} skipped.`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
