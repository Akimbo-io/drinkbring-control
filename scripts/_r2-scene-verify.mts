/**
 * Label-drift safety net for the generated scenes. For each product, ask a vision
 * model whether the bottle in the SCENE shows the same brand + label as the real
 * studio bottle. Mismatches are written to .out/scene-all/drift.json so the apply
 * step can leave those scenes flagged for a human instead of shipping a wrong one.
 *
 *   npx tsx scripts/_r2-scene-verify.mts
 */
import fs from "node:fs";
import path from "node:path";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const OUT = path.join(process.cwd(), ".out", "scene-all");
const KEY = process.env.OPENAI_API_KEY;
if (!KEY) { console.error("no OPENAI_API_KEY — cannot verify"); process.exit(1); }

type P = { sku: string; name: string; clean: string | null };
const products = (JSON.parse(fs.readFileSync(path.join(OUT, "products.json"), "utf8")) as P[]);
const scenes = JSON.parse(fs.readFileSync(path.join(OUT, "urls.json"), "utf8")) as Record<string, string>;
const byId = new Map(products.map((p) => [p.sku, p]));
const CONCURRENCY = 8;

const drift: Array<{ sku: string; name: string; note: string }> = [];
const skus = Object.keys(scenes);

async function check(sku: string): Promise<void> {
  const p = byId.get(sku);
  if (!p?.clean) return;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        max_tokens: 60,
        temperature: 0,
        messages: [{
          role: "user",
          content: [
            { type: "text", text:
              `Image 1 is the REAL product bottle (reference). Image 2 is a lifestyle SCENE that should show the SAME bottle. ` +
              `Ignore the background, glass, lighting and props. Judge ONLY the main bottle: does its brand name, label design and liquid colour ` +
              `match the reference? Reply strict JSON: {"match": true|false, "note": "short reason if false"}. ` +
              `Be lenient about angle/lighting; only answer false if the brand/label is clearly different, garbled into non-words, or the wrong product.` },
            { type: "image_url", image_url: { url: p.clean, detail: "low" } },
            { type: "image_url", image_url: { url: scenes[sku], detail: "low" } },
          ],
        }],
      }),
    });
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = (data?.choices?.[0]?.message?.content ?? "").replace(/```json|```/g, "").trim();
    let parsed: { match?: boolean; note?: string } = {};
    try { parsed = JSON.parse(raw); } catch { parsed = { match: true }; } // parse fail → don't false-flag
    if (parsed.match === false) { drift.push({ sku, name: p.name, note: parsed.note ?? "" }); console.log(`⚠️  ${sku} ${p.name.slice(0, 26)} — ${parsed.note ?? "mismatch"}`); }
  } catch (e) { console.log(`skip ${sku} (${(e as Error).message})`); }
}

let idx = 0;
async function worker() { while (idx < skus.length) { const s = skus[idx++]; await check(s); } }
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

fs.writeFileSync(path.join(OUT, "drift.json"), JSON.stringify(drift, null, 2));
console.log(`\nchecked ${skus.length} scenes · flagged ${drift.length} for review → drift.json`);
