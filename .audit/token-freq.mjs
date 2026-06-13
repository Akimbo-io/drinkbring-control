import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildIndex } from "../src/lib/scrape/matcher.mjs";
const env = Object.fromEntries(readFileSync(".env","utf8").split("\n").filter(l=>l&&!l.trimStart().startsWith("#")&&l.includes("=")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const products=[]; for(let f=0;;f+=1000){const{data}=await sb.from("products").select("id,name").order("id").range(f,f+999);products.push(...(data??[]));if(!data||data.length<1000)break;}
const index = buildIndex(products);
// distinctive cutoff: weight >= 0.25 ⇔ freq <= ~50
const freq = (t)=> index.index.has(t)?index.index.get(t).size:0;
const weight = (t)=> index.tokenWeight.get(t) ?? 0;
const words = ["double","triple","cask","wood","oak","sherry","port","smoky","peated","finish","single","malt","quarter","virgin","rum","bourbon","caribbean","french","american","spanish","amontillado","oloroso","px","reserve","special","select","distillers","edition","batch","cu","carta","blanca","anejo","reserva","gran","XO","vsop","vs","blue","black","red","gold","12","10","18","15"];
console.log("token        freq  weight  distinctive?");
for(const w of words){const f=freq(w),wt=weight(w);console.log(`  ${w.padEnd(12)} ${String(f).padStart(4)}  ${wt.toFixed(3)}  ${wt>=0.25?"YES":"no"}`);}
