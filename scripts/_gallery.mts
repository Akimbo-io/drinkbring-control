import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR = process.argv[2];
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const products: [string,string,string][] = [
  ["greygoose", "Грей Гус 0.7", "Водка"],
  ["ciroc", "Сирок 0.7", "Водка"],
  ["absolut", "Абсолют 0.7", "Водка"],
];
for (const [slug,name,cat] of products) {
  const url = await findProductSourceImage(name, cat);
  if (!url) { console.log(`${slug}: NO SOURCE`); continue; }
  const r = await fetch(url); if (!r.ok) { console.log(`${slug}: fetch ${r.status}`); continue; }
  const src = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(`${SCR}/g-${slug}-src.png`, src);
  for (const mode of ["before","after"]) {
    if (mode === "before") process.env.CATALOG_SIM_BEFORE = "1"; else delete process.env.CATALOG_SIM_BEFORE;
    const out = await composeCleanStudio(src);
    if (out) { fs.writeFileSync(`${SCR}/g-${slug}-${mode}.png`, out); console.log(`${slug} ${mode}: ${(out.length/1024|0)}kB`); }
    else console.log(`${slug} ${mode}: BAILED`);
  }
}
