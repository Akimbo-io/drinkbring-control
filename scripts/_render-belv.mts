import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const SCR=process.argv[2];
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const out = await composeCleanStudio(fs.readFileSync(`${SCR}/belv-source.png`));
if(out){fs.writeFileSync(`${SCR}/belv-fixed.png`, out); console.log("wrote belv-fixed.png", (out.length/1024|0)+"kB");}
