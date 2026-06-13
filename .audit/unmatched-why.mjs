// Categorize WHY each DrinksTrade row is still unmatched: mini, odd-volume,
// bundle, brand-not-in-catalog, or "should match" (recoverable). Read-only.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";
const env = Object.fromEntries(readFileSync(".env","utf8").split("\n").filter(l=>l&&!l.trimStart().startsWith("#")&&l.includes("=")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const products=[]; for(let f=0;;f+=1000){const{data}=await sb.from("products").select("id,name").order("id").range(f,f+999);products.push(...(data??[]));if(!data||data.length<1000)break;}
const index=buildIndex(products);
const{data:shops}=await sb.from("competitor_shops").select("id,name");
const dtId=shops.find(s=>s.name.toLowerCase().includes("drinkstrade")).id;
const raw=[]; for(let f=0;;f+=1000){const{data}=await sb.from("competitor_products_raw").select("name,volume_ml").eq("shop_id",dtId).order("id").range(f,f+999);raw.push(...(data??[]));if(!data||data.length<1000)break;}

const bucket={matched:0,mini:0,bigVol:0,bundle:0,oddVol:0,unknownBrand:0,shouldMatch:0};
const shouldEx=[];
const isBundle=(n)=>/(?:пакет|комплект|миниатюр|подаръч|подарък|\bмини\b|\bx\b|\bх\b|\+\s*\d|\d\s*[xх×]\s*\d|чаш|кутия за|туба за|табл)/i.test(n);
for(const r of raw){
  const cands=findMatches(r.name,r.volume_ml,products,index);
  if(cands.length){bucket.matched++;continue;}
  const v=r.volume_ml;
  if(v!=null&&v<=350){bucket.mini++;continue;}
  if(v!=null&&v>=1000){bucket.bigVol++;continue;}
  if(isBundle(r.name)){bucket.bundle++;continue;}
  if(v!=null&&v!==700){bucket.oddVol++;continue;}
  // 700ml (or unknown) single bottle still unmatched → does the brand exist in our catalog?
  const toks=r.name.toLowerCase().replace(/[„""''«».,()]/g," ").split(/[\s/\\-]+/).filter(t=>t.length>=3);
  // crude: any token (or its alias) is a known latin brand token in our index with rare weight
  let known=false;
  for(const t of toks){ if(index.index.has(t)&&index.index.get(t).size<=60&&(index.tokenWeight.get(t)??0)>=0.25){known=true;break;} }
  if(known){bucket.shouldMatch++; if(shouldEx.length<25)shouldEx.push(r.name.slice(0,60));}
  else bucket.unknownBrand++;
}
console.log("DrinksTrade 1299 rows — why unmatched:");
for(const[k,v]of Object.entries(bucket))console.log(`  ${k.padEnd(13)} ${v}`);
console.log("\n'shouldMatch' examples (recoverable - brand in our catalog, 700ml/unknown, no mini/bundle):");
for(const e of shouldEx)console.log("  "+e);
