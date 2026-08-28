/** Vision-audit every cached brand slide (catalog/brands/*.png) against its brand
 *  name. Reports which are wrong (an Xbox-for-Belvedere class error from the
 *  gate's old fail-open). Pass "delete" as arg 1 to remove the bad ones.
 *  ~$0.001/slide via gpt-4o-mini. Read-only unless "delete". */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const DEL = process.argv[2] === "delete";
const { createClient } = await import("@supabase/supabase-js");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const KEY = process.env.OPENAI_API_KEY!;

const all: { name: string }[] = [];
for (let off = 0; ; off += 100) {
  const { data, error } = await sb.storage.from("media").list("catalog/brands", { limit: 100, offset: off });
  if (error) { console.error(error.message); break; }
  if (!data?.length) break;
  all.push(...data.filter(f => f.name.endsWith(".png")));
  if (data.length < 100) break;
}
console.log(`cached brand slides: ${all.length}`);

const slug2brand = (n: string) => n.replace(/\.png$/, "").split("-").map(w => w ? w[0].toUpperCase()+w.slice(1) : w).join(" ");
const bad: string[] = [];
let checked = 0;
for (const f of all) {
  const brand = slug2brand(f.name);
  const url = sb.storage.from("media").getPublicUrl(`catalog/brands/${f.name}`).data.publicUrl;
  let buf: Buffer;
  try { const r = await fetch(url); if (!r.ok) { console.log(`  ?? ${f.name} fetch ${r.status}`); continue; } buf = Buffer.from(await r.arrayBuffer()); }
  catch { continue; }
  const dataUrl = `data:image/png;base64,${buf.toString("base64")}`;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", { method:"POST",
      headers:{Authorization:`Bearer ${KEY}`,"Content-Type":"application/json"},
      body: JSON.stringify({model:"gpt-4o-mini",max_tokens:3,temperature:0,messages:[{role:"user",content:[
        {type:"text",text:`This image is supposed to be the brand logo/wordmark of the drinks brand "${brand}". Answer "yes" if it plausibly is that brand's logo, wordmark, emblem, or a stylized name card. Answer "no" if it is clearly a DIFFERENT company's logo (e.g. a tech/car/sports logo), a photo, poster, or unrelated icon. Reply ONLY "yes" or "no".`},
        {type:"image_url",image_url:{url:dataUrl,detail:"low"}}]}]}) });
    const j:any = await res.json();
    const ans = (j?.choices?.[0]?.message?.content ?? "").trim().toLowerCase();
    checked++;
    if (ans.startsWith("n")) { bad.push(f.name); console.log(`  ❌ ${f.name}  (as "${brand}")`); }
  } catch(e){ console.log(`  err ${f.name}: ${(e as Error).message}`); }
}
console.log(`\nchecked ${checked}, BAD ${bad.length}: ${bad.join(", ") || "none"}`);
if (DEL && bad.length) {
  const { error } = await sb.storage.from("media").remove(bad.map(n => `catalog/brands/${n}`));
  console.log(error ? `delete failed: ${error.message}` : `deleted ${bad.length} bad slides (will regenerate on next push)`);
}
