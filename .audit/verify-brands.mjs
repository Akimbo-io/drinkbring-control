import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buildIndex } from "../src/lib/scrape/matcher.mjs";

const env = Object.fromEntries(
  readFileSync(".env", "utf8").split("\n")
    .filter((l) => l && !l.trimStart().startsWith("#") && l.includes("="))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const products = [];
for (let f = 0; ; f += 1000) {
  const { data } = await sb.from("products").select("id,name").order("id").range(f, f + 999);
  products.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}
const index = buildIndex(products);
const inCatalog = (t) => (index.index.has(t) ? index.index.get(t).size : 0);

const cand = [
  ["макалън", "macallan"], ["аберлор", "aberlour"], ["аберфелди", "aberfeldy"], ["гленфарклас", "glenfarclas"],
  ["бунахабен", "bunnahabhain"], ["кардю", "cardhu"], ["ломонд", "lomond"], ["едрадур", "edradour"],
  ["грантс", "grants"], ["грант", "grant"], ["салют", "salute"], ["феймъс", "famous"], ["граус", "grouse"],
  ["ханки", "hankey"], ["банистър", "bannister"], ["джеймисън", "jameson"], ["уудфорд", "woodford"],
  ["собиески", "sobieski"], ["плантейшън", "plantation"], ["барсело", "barcelo"], ["диктадор", "dictador"],
  ["метакса", "metaxa"], ["готие", "gautier"], ["арарат", "ararat"], ["плиска", "pliska"], ["мейкърс", "makers"],
  ["роберто", "roberto"], ["кавали", "cavalli"], ["дюар", "dewars"], ["дюарс", "dewars"], ["катти", "cutty"],
  ["сарк", "sark"], ["хайн", "hine"], ["парк", "park"], ["лох", "loch"], ["грант", "grant"],
  ["исперитус", "isperitus"], ["атлантик", "atlantic"], ["диса", "disaronno"], ["карти", "cutty"],
  ["крафтър", "crafter"], ["краскова", "x"], ["ной", "noy"], ["шустов", "shustov"], ["манастирска", "x"],
];
console.log("cyr            latin           #ourProducts");
for (const [c, l] of cand) console.log(`  ${c.padEnd(14)} ${l.padEnd(15)} ${inCatalog(l)}`);
