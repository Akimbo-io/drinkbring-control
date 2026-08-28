import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR=process.argv[2];
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const { findProductSourceImage } = await import("../src/lib/image-search");
const local: [string,string][] = [["greygoose","g-greygoose-src.png"],["belvedere","belv-source.png"]];
for(const [slug,f] of local){ const out = await composeCleanStudio(fs.readFileSync(`${SCR}/${f}`)); if(out){fs.writeFileSync(`${SCR}/u-${slug}.png`,out);console.log(`${slug}: ${(out.length/1024|0)}kB`);} else console.log(`${slug}: BAILED`);}
const web: [string,string,string][] = [["fourroses","4 РОЗИ 1Л/40","Уиски"],["wine","Вино Тагаро 0.75","Вино"]];
for(const [slug,name,cat] of web){ const url=await findProductSourceImage(name,cat); if(!url){console.log(`${slug}: no src`);continue;} const r=await fetch(url,{headers:{"user-agent":"Mozilla/5.0"}}); if(!r.ok){console.log(`${slug}: ${r.status}`);continue;} const src=Buffer.from(await r.arrayBuffer()); const out=await composeCleanStudio(src); if(out){fs.writeFileSync(`${SCR}/u-${slug}.png`,out);console.log(`${slug}: ${(out.length/1024|0)}kB`);} else console.log(`${slug}: BAILED`);}
