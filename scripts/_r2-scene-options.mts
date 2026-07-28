/**
 * Scene STYLE exploration: render the same bottle (SKU 4 Four Roses) in several
 * different settings/lighting so the operator can pick a house look. Bottle is
 * kept centered + label locked; only the environment changes. All jobs run in
 * parallel. No badge (judging the scene, not the stamp). → .out/scene-opt/
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-opt");
fs.mkdirSync(OUT, { recursive: true });
const { submitKieJob, pollKieJob } = await import("../src/lib/social-image");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const ref = `${sb.storage.from("media").getPublicUrl("catalog/4-clean.png").data.publicUrl}?v=${Date.now()}`;

const BASE =
  "Photorealistic premium e-commerce lifestyle product scene. Take ONLY the bottle from the reference image and " +
  "place it standing, CENTERED, as the clear main subject with balanced space on the left and right. " +
  "Keep the bottle shape, liquid colour and the EXACT label artwork and text identical to the reference — " +
  "do not alter, translate, redraw or invent any label detail or text. Do NOT include any box, carton or packaging. " +
  "Remove any round sticker or watermark. Photorealistic, sharp focus on the bottle, tasteful shallow depth of field. ";

const STYLES: Array<{ id: string; setting: string }> = [
  { id: "1-warm-bar", setting: "Setting: rustic American bourbon bar, reclaimed dark wood bar top, warm tungsten glow, soft golden bokeh of bottles behind, a rocks glass with a large ice cube to the left, smoky cinematic atmosphere." },
  { id: "2-marble-studio", setting: "Setting: bright minimalist studio, honed white and grey marble surface, soft diffused daylight from the side, clean airy premium look, a subtle soft shadow and gentle reflection, pale neutral seamless background." },
  { id: "3-dark-spotlight", setting: "Setting: dramatic dark luxury, near-black background, a single soft spotlight from the upper left making the bottle glow, polished black stone surface with a clean mirror reflection, refined moody atmosphere." },
  { id: "4-sunlit-wood", setting: "Setting: cozy lifestyle, warm sunlit reclaimed-wood table by a window, soft natural golden-hour light, softly blurred green foliage in the background, inviting premium mood." },
  { id: "5-smoke", setting: "Setting: ultra-premium showcase, dark charcoal backdrop with soft drifting smoke, a beam of light on the bottle, wet reflective black surface, dramatic and elegant." },
];

// Submit all in parallel.
const jobs = await Promise.all(STYLES.map(async (s) => {
  const r = await submitKieJob(BASE + s.setting, { size: "1:1", refImageUrl: ref });
  console.log(`${s.id}: ${"taskId" in r ? "submitted" : "SUBMIT FAIL " + r.error}`);
  return { ...s, taskId: "taskId" in r ? r.taskId : "" };
}));

// Poll all concurrently.
async function waitFor(taskId: string): Promise<string | null> {
  if (!taskId) return null;
  for (let i = 0; i < 70; i++) {
    const p = await pollKieJob(taskId);
    if ("url" in p) return p.url;
    if ("error" in p) return null;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return null;
}
const done = await Promise.all(jobs.map(async (j) => {
  const url = await waitFor(j.taskId);
  if (!url) { console.log(`${j.id}: FAILED/timeout`); return { ...j, ok: false }; }
  try {
    const buf = sanitizePngForCanvas(Buffer.from(await (await fetch(url)).arrayBuffer()));
    fs.writeFileSync(path.join(OUT, `${j.id}.png`), buf);
    console.log(`${j.id}: ✅`);
    return { ...j, ok: true };
  } catch { console.log(`${j.id}: download fail`); return { ...j, ok: false }; }
}));
console.log(`\n${done.filter((d) => d.ok).length}/${STYLES.length} styles rendered → ${OUT}`);
