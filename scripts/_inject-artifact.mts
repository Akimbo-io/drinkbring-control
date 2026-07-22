/** Substitute the {{key}} placeholders with the base64 data URIs. */
import fs from "node:fs";
const SP = "C:/Users/babas/AppData/Local/Temp/claude/C--Users-babas-OneDrive-Documents-Coding-Alcohol/d929c3d1-c80c-454e-b84b-7c98e54afe34/scratchpad";
const imgs: Record<string, string> = JSON.parse(fs.readFileSync(".out/artifact-images.json", "utf8"));
let html = fs.readFileSync(`${SP}/catalog-template.html`, "utf8");
const missing: string[] = [];
html = html.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
  if (!imgs[k]) { missing.push(k); return ""; }
  return imgs[k];
});
if (missing.length) console.error("MISSING:", [...new Set(missing)].join(", "));
fs.writeFileSync(`${SP}/catalog-images.html`, html);
console.log(`${(html.length / 1024).toFixed(0)}kB written`);
