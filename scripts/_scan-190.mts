/**
 * Run the strict single-bottle check over the CURRENT clean slide of all 190
 * products, to get the exact list of ones still bad (box / set / glasses /
 * smeared clear glass) beyond the 54 we already fixed. The finished slides carry
 * our small corner badge — the prompt is told to ignore it. Read-only.
 *
 *   npx tsx scripts/_scan-190.mts
 */
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const BATCH_ID = "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const KEY = process.env.OPENAI_API_KEY!;

const { data: batch } = await sb.from("catalog_review_batches").select("state").eq("id", BATCH_ID).single();
// deno-lint-ignore no-explicit-any
const rows: any[] = (batch as any).state.rows ?? [];
const alreadyFixed = new Set(Object.keys(JSON.parse(fs.readFileSync(".out/studio-urls.json", "utf8"))));

async function judge(buf: Buffer, ct: string, name: string): Promise<"ok" | "bad" | "?"> {
  const dataUrl = `data:${ct};base64,${buf.toString("base64")}`;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini", max_tokens: 3, temperature: 0,
        messages: [{ role: "user", content: [
          { type: "text", text:
            `Finished e-commerce slide for "${name}": a product on a white background with a small round shop logo stamped in one corner — IGNORE that corner logo. ` +
            `Answer "bad" if the MAIN subject is a gift box / carton / tin / presentation case, OR there are two or more bottles, OR the bottle is shown together with glasses / props, OR the bottle is clear glass that looks smeared, ghosted or washed-out. ` +
            `Answer "ok" if it is one clean, solid-looking single bottle or can. Reply ONLY "ok" or "bad".` },
          { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
        ] }],
      }),
    });
    if (!res.ok) return "?";
    const d = await res.json() as any;
    const a = (d?.choices?.[0]?.message?.content ?? "").trim().toLowerCase();
    return a.startsWith("b") ? "bad" : a.startsWith("o") ? "ok" : "?";
  } catch { return "?"; }
}

const bad: Array<{ sku: string; name: string }> = [];
let checked = 0;
for (const r of rows) {
  if (!r.sku || alreadyFixed.has(r.sku)) continue; // skip the 38 known-good
  const url: string | undefined = r.imageSlots?.clean;
  if (!url) { bad.push({ sku: r.sku, name: (r.name ?? "").slice(0, 40) }); continue; }
  let buf: Buffer | null = null; let ct = "image/png";
  try { const rr = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } }); if (rr.ok) { buf = Buffer.from(await rr.arrayBuffer()); ct = rr.headers.get("content-type") ?? ct; } } catch {}
  if (!buf) { bad.push({ sku: r.sku, name: (r.name ?? "").slice(0, 40) }); continue; }
  const v = await judge(buf, ct, r.name ?? "");
  checked++;
  if (v === "bad") { bad.push({ sku: r.sku, name: (r.name ?? "").slice(0, 40) }); console.log(`BAD  ${r.sku} ${(r.name ?? "").slice(0, 40)}`); }
}
fs.writeFileSync(".out/scan-190-bad.json", JSON.stringify(bad, null, 2));
console.log(`\nchecked ${checked} unfixed slides · flagged ${bad.length} still-bad`);
