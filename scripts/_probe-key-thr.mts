import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR = process.argv[2];
const src = fs.readFileSync(`${SCR}/belv-source.png`); // full Belvedere bottle
for (const thr of ["230","243"]) {
  process.env.CATALOG_KEY_THR = thr;
  // fresh import each time so the module re-reads env (it reads per-call, so one import is fine)
  const { composeCleanStudio } = await import(`../src/lib/catalog-images?thr=${thr}`);
  const out = await composeCleanStudio(src);
  if (out) { fs.writeFileSync(`${SCR}/belv-thr${thr}.png`, out); console.log(`Belvedere thr=${thr}: ${(out.length/1024).toFixed(0)}kB`); }
  else console.log(`Belvedere thr=${thr}: BAILED`);
}
