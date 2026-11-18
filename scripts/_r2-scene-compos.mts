/**
 * Scene COMPOSITION exploration for SKU 4 (Four Roses): same warm bourbon-bar
 * mood, but genuinely different staging/arrangement (not just a centered bottle
 * on a backdrop). Bottle + label kept exact; the serve/props/framing change.
 * Parallel render, no badge. → .out/scene-compos/
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-compos");
fs.mkdirSync(OUT, { recursive: true });
const { submitKieJob, pollKieJob } = await import("../src/lib/social-image");
const { sanitizePngForCanvas } = await import("../src/lib/png-sanitize");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const ref = `${sb.storage.from("media").getPublicUrl("catalog/4-clean.png").data.publicUrl}?v=${Date.now()}`;

// Shared: lock the product, warm bourbon-bar mood, no packaging.
const LOCK =
  "Use ONLY the exact bottle from the reference image — keep its shape, liquid colour and the EXACT label " +
  "artwork and text identical, do not redraw, translate or invent any label detail. Keep the bottle STANDING and " +
  "UPRIGHT (never poured or tilted). No gift box or packaging. Remove any round sticker or watermark. " +
  "Photorealistic, warm rustic bourbon-bar mood, dark wood, warm tungsten light, golden bokeh, cinematic depth of field. ";

const COMPOS: Array<{ id: string; prompt: string }> = [
  { id: "A-serve-right", prompt: LOCK + "COMPOSITION: place the bottle standing on the RIGHT third of the frame; in the LEFT foreground a poured rocks glass of bourbon with a large clear ice cube, slightly out of focus. Editorial rule-of-thirds staging." },
  { id: "B-old-fashioned", prompt: LOCK + "COMPOSITION: rich still life — the bottle standing to one side, beside it a finished Old Fashioned cocktail (amber, large clear ice cube, orange peel twist), a couple of whole oranges and scattered bar tools on the dark wood bar." },
  { id: "C-cinematic-left", prompt: LOCK + "COMPOSITION: wide cinematic frame, the bottle standing on the LEFT third on a dark wood bar, the right two-thirds filled with deep warm out-of-focus whisky-bar bokeh, a softly blurred lowball glass in the mid background. Moody film look." },
  { id: "D-angled-rail", prompt: LOCK + "COMPOSITION: the bottle standing at a slight three-quarter angle on a polished brass bar rail, a backlit spirits shelf deeply blurred behind, a lowball glass with ice just to the side, premium lifestyle." },
  { id: "E-tall-pour-glass", prompt: LOCK + "COMPOSITION: the bottle standing centre-left with a freshly poured neat glass of bourbon beside it catching the light, a scatter of ice and a single orange twist on the bar, warm intimate close-up." },
  { id: "F-shelf-context", prompt: LOCK + "COMPOSITION: the bottle standing on a rustic wooden back-bar shelf among softly blurred other bottles and warm Edison-bulb light, a stack of lowball glasses nearby, lived-in premium bar context." },
];

const jobs = await Promise.all(COMPOS.map(async (s) => {
  const r = await submitKieJob(s.prompt, { size: "1:1", refImageUrl: ref });
  console.log(`${s.id}: ${"taskId" in r ? "submitted" : "SUBMIT FAIL " + r.error}`);
  return { ...s, taskId: "taskId" in r ? r.taskId : "" };
}));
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
  if (!url) { console.log(`${j.id}: FAILED/timeout`); return false; }
  try { fs.writeFileSync(path.join(OUT, `${j.id}.png`), sanitizePngForCanvas(Buffer.from(await (await fetch(url)).arrayBuffer()))); console.log(`${j.id}: ✅`); return true; }
  catch { console.log(`${j.id}: download fail`); return false; }
}));
console.log(`\n${done.filter(Boolean).length}/${COMPOS.length} compositions rendered → ${OUT}`);
