import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
// @ts-ignore
const { buildIndex, findMatches } = await import("../src/lib/scrape/matcher.mjs");
const sb = getSupabaseAdminClient()!;
const out:any[]=[]; const PAGE=1000;
for(let from=0;;from+=PAGE){const {data}=await sb.from("products").select("id,name,price,url").range(from,from+PAGE-1); if(!data||!data.length)break; out.push(...data); if(data.length<PAGE)break;}
console.log("mirror size:", out.length);
const index = buildIndex(out);
const name = "АРДБЕГ 5Г. УИЙ БИЙСТИ 0.7/47.4";
const matches = findMatches(name, 700, out, index, { threshold: 0.0 }); // threshold 0 to see ALL scores
console.log("\ntop matches for:", name);
for(const m of matches.slice(0,6)){ const p=out.find((x:any)=>x.id===m.productId); console.log((m.confidence).toFixed(3), "|", p?.name); }
const wee = matches.find((m:any)=> m.productId===292);
console.log("\nWee Beastie (292) score:", wee? wee.confidence.toFixed(3) : "NOT IN MATCHES (0)");
console.log("dedup FLOOR is 0.45 → below that = shown as NEW");
