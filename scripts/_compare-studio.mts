/**
 * Side-by-side of the two studio composers on the SAME fresh source photo
 * (no cached/previous images): the OLD live one (composeCleanStudio, flood-fills
 * the bg → eats clear glass) vs the NEW one (composeStudioNoKey, keeps the glass
 * + contact shadow). Picks a random clear-glass vodka (where the two differ).
 * Writes a comparison HTML to $CLAUDE_JOB_DIR/tmp/studio-compare.html.
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const { findProductSourceImage } = await import("../src/lib/image-search");

// Clear-glass candidates — transparent bottle + clear liquid, exactly the case
// the old flood-fill washes out. Random pick honours "random product".
const CANDIDATES = [
  { name: "Belvedere Vodka", category: "Водка" },
  { name: "Finlandia Vodka", category: "Водка" },
  { name: "Grey Goose Vodka", category: "Водка" },
  { name: "Absolut Vodka", category: "Водка" },
  { name: "Beluga Noble Vodka", category: "Водка" },
  { name: "Russian Standard Vodka", category: "Водка" },
  { name: "Tanqueray London Dry Gin", category: "Джин" },
];

const shuffled = [...CANDIDATES].sort(() => Math.random() - 0.5);

let picked: { name: string; category: string } | null = null;
let srcUrl: string | null = null;
for (const c of shuffled) {
  process.stdout.write(`trying "${c.name}" … `);
  try {
    const found = await findProductSourceImage(c.name, c.category);
    if (found) { picked = c; srcUrl = found; console.log("source found ✅"); break; }
    console.log("no source, next");
  } catch (e) { console.log(`search error (${(e as Error).message}), next`); }
}
if (!picked || !srcUrl) { console.error("Could not find a source photo for any candidate."); process.exit(1); }

console.log(`\nProduct: ${picked.name}\nSource:  ${srcUrl}\n`);
const srcBuf = Buffer.from(await (await fetch(srcUrl)).arrayBuffer());

console.log("running OLD composeCleanStudio …");
const oldBuf = await composeCleanStudio(srcBuf);
console.log(oldBuf ? "  ok" : "  returned null (would fall back to AI on the live site)");
console.log("running NEW composeStudioNoKey …");
const newBuf = await composeStudioNoKey(srcBuf);
console.log(newBuf ? "  ok" : "  returned null");

const b64 = (b: Buffer | null, mime = "image/png") => (b ? `data:${mime};base64,${b.toString("base64")}` : "");
const srcMime = srcUrl.match(/\.png(\?|$)/i) ? "image/png" : "image/jpeg";

const html = `<title>Студио — старо срещу ново</title>
<style>
  :root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;}
  *{box-sizing:border-box;}
  body{margin:0;background:#2a251d;color:#f4efe6;padding:26px;}
  @media (prefers-color-scheme: light){body{background:#efe9df;color:#2a251d;}}
  h1{font-size:20px;margin:0 0 4px;}
  .meta{font-size:12.5px;color:#b9ad9a;margin:0 0 22px;}
  @media (prefers-color-scheme: light){.meta{color:#6a6256;}}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;max-width:1200px;}
  .card{background:#fff;border-radius:14px;overflow:hidden;border:1px solid rgba(0,0,0,.12);box-shadow:0 14px 40px rgba(0,0,0,.28);}
  .card img{display:block;width:100%;background:#fff;}
  .cap{padding:11px 13px;}
  .cap .t{font-size:13px;font-weight:700;color:#17140f;}
  .cap .d{font-size:11.5px;color:#6a6256;margin-top:3px;line-height:1.45;}
  .tag{display:inline-block;font-size:10px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;padding:2px 7px;border-radius:6px;margin-bottom:6px;}
  .tag.old{background:#fde8e8;color:#9f1239;}
  .tag.new{background:#e4f2e8;color:#15803d;}
  .tag.src{background:#eee7d8;color:#6a6256;}
  .empty{aspect-ratio:1;display:grid;place-items:center;color:#9f1239;font-size:12px;text-align:center;padding:20px;background:#faf6f0;}
  @media (max-width:800px){.grid{grid-template-columns:1fr;}}
</style>
<h1>Студийна снимка — старо срещу ново</h1>
<p class="meta">Продукт: <b>${picked.name}</b> · един и същ пресен източник, без стари изображения · ${new Date().toISOString().slice(0,10)}</p>
<div class="grid">
  <div class="card">
    <img src="${b64(srcBuf, srcMime)}" alt="source">
    <div class="cap"><span class="tag src">Източник</span><div class="t">Намерената снимка</div>
      <div class="d">Каквото търсенето върна за този продукт (влиза и в двата метода).</div></div>
  </div>
  <div class="card">
    ${oldBuf ? `<img src="${b64(oldBuf)}" alt="old">` : `<div class="empty">Върна празно, на живо би паднало към платен AI рендер.</div>`}
    <div class="cap"><span class="tag old">Сегашно на живо</span><div class="t">composeCleanStudio</div>
      <div class="d">Изтрива фона чрез заливане с бяло. При прозрачно стъкло бутилката се разтваря в бялото.</div></div>
  </div>
  <div class="card">
    ${newBuf ? `<img src="${b64(newBuf)}" alt="new">` : `<div class="empty">Върна празно.</div>`}
    <div class="cap"><span class="tag new">Ново (още не е на живо)</span><div class="t">composeStudioNoKey</div>
      <div class="d">Запазва стъклото непокътнато и добавя мека контактна сянка, за да стъпи бутилката.</div></div>
  </div>
</div>`;

const outDir = (process.env.CLAUDE_JOB_DIR || ".") + "/tmp";
fs.mkdirSync(outDir, { recursive: true });
const outPath = outDir + "/studio-compare.html";
fs.writeFileSync(outPath, html);
// also drop the raw PNGs for reference
fs.mkdirSync(".out", { recursive: true });
if (oldBuf) fs.writeFileSync(".out/studio-old.png", oldBuf);
if (newBuf) fs.writeFileSync(".out/studio-new.png", newBuf);
fs.writeFileSync(".out/studio-source." + (srcMime === "image/png" ? "png" : "jpg"), srcBuf);
console.log(`\ncomparison → ${outPath}`);
console.log(`PNGs → .out/studio-{source,old,new}.*`);
