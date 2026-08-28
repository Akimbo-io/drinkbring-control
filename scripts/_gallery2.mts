import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR = process.argv[2];
const { findProductSourceImage } = await import("../src/lib/image-search");
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const products: [string,string,string][] = [
  ["finlandia","Финландия 0.7","Водка"],
  ["beluga","Белуга 0.7","Водка"],
  ["russianstd","Руски Стандарт 0.7","Водка"],
  ["bombay","Бомбай Сапфир 0.7","Джин"],
  ["hendricks","Хендрикс 0.7","Джин"],
];
for (const [slug,name,cat] of products) {
  try {
    const url = await findProductSourceImage(name, cat);
    if (!url) { console.log(`${slug}: NO SOURCE`); continue; }
    const r = await fetch(url); if (!r.ok) { console.log(`${slug}: fetch ${r.status}`); continue; }
    const src = Buffer.from(await r.arrayBuffer());
    process.env.CATALOG_SIM_BEFORE = "1"; const before = await composeCleanStudio(src);
    delete process.env.CATALOG_SIM_BEFORE; const after = await composeCleanStudio(src);
    const diff = before && after ? Math.abs(before.length - after.length) : -1;
    const affected = diff > 3000;
    if (before) fs.writeFileSync(`${SCR}/g-${slug}-before.png`, before);
    if (after) fs.writeFileSync(`${SCR}/g-${slug}-after.png`, after);
    console.log(`${slug}: before=${before?(before.length/1024|0)+'kB':'bail'} after=${after?(after.length/1024|0)+'kB':'bail'} ${affected?'*** AFFECTED ***':'(unchanged)'}`);
  } catch(e){ console.log(`${slug}: ERR ${(e as Error).message}`); }
}
