// Distinct products that match at least one competitor offer, across ALL shops,
// with the current (edited) aliases. This is the "Следени продукти" number.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";
const env = Object.fromEntries(readFileSync(".env","utf8").split("\n").filter(l=>l&&!l.trimStart().startsWith("#")&&l.includes("=")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const products=[]; for(let f=0;;f+=1000){const{data}=await sb.from("products").select("id,name").order("id").range(f,f+999);products.push(...(data??[]));if(!data||data.length<1000)break;}
const index=buildIndex(products);
const raw=[]; for(let f=0;;f+=1000){const{data}=await sb.from("competitor_products_raw").select("name,volume_ml,shop_id").order("id").range(f,f+999);raw.push(...(data??[]));if(!data||data.length<1000)break;}
const distinct=new Set(); const perShop={};
for(const r of raw){
  const c=findMatches(r.name,r.volume_ml,products,index);
  if(c.length){distinct.add(c[0].productId);perShop[r.shop_id]=(perShop[r.shop_id]||0)+1;}
}
console.log("DISTINCT tracked products (all shops, new aliases):", distinct.size);
console.log("(live DB currently shows 573)");
