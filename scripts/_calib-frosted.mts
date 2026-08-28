import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
process.env.CATALOG_STUDIO_DEBUG = "1";
const SCR = process.argv[2];
const { composeCleanStudio } = await import("../src/lib/catalog-images");
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" };
const cases: [string,string][] = [
  ["Belvedere (CLEAR - should BAIL)", "file:"+SCR+"/belv-source.png"],
  ["Four Roses (opaque - keep)", "https://drindrink.com/wp-content/uploads/2017/09/140A-FOUR-ROSES-70CL.jpg"],
  ["Jack Daniels (opaque - keep)", "https://drindrink.com/wp-content/uploads/2018/03/JACK-DANIELS-70CL.jpg"],
  ["Absolut (clear-ish blue - watch)", "https://drindrink.com/wp-content/uploads/2017/09/ABSOLUT-BLUE-70CL.jpg"],
];
for (const [name,url] of cases) {
  let buf: Buffer;
  try {
    if (url.startsWith("file:")) buf = fs.readFileSync(url.slice(5));
    else { const r = await fetch(url, {headers:UA}); if(!r.ok){console.log(`\n### ${name}: fetch ${r.status} SKIP`);continue;} buf = Buffer.from(await r.arrayBuffer()); }
  } catch(e){ console.log(`\n### ${name}: err ${(e as Error).message}`); continue; }
  process.stdout.write(`\n### ${name} `);
  const out = await composeCleanStudio(buf);
  console.log(out ? `=> COMPOSED (${(out.length/1024).toFixed(0)}kB, kept)` : `=> BAILED (null → AI render)`);
}
