import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const SCR = process.argv[2];
const t0 = Date.now();
const { generateBrandSlide } = await import("../src/lib/brand-logo");
const r = await generateBrandSlide("БЕЛВЕДЕРЕ 6/40", "catalog/tmp/belv-test", undefined);
console.log(`brand slide (fresh): ${JSON.stringify(r)}  in ${((Date.now()-t0)/1000).toFixed(1)}s`);
if ("url" in r) { const b = Buffer.from(await (await fetch(r.url)).arrayBuffer()); fs.writeFileSync(`${SCR}/belvedere-brand-fresh.png`, b); console.log(`saved ${(b.length/1024).toFixed(0)}kB`); }
