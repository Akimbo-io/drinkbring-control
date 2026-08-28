import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR=process.argv[2];
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const src = fs.readFileSync(`${SCR}/g-greygoose-src.png`);
for(const thr of ["230","245","248","251"]){
  process.env.CATALOG_KEY_THR=thr;
  const out = await composeCleanStudio(src);
  if(out){fs.writeFileSync(`${SCR}/gg-thr${thr}.png`,out);console.log(`thr=${thr}: ${(out.length/1024|0)}kB`);}else console.log(`thr=${thr}: BAILED`);
}
