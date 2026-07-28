import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getProduct } = await import("../src/lib/cloudcart");
const res = await getProduct(7973);
const a:any = (res as any).product?.attributes ?? {};
console.log("product 7973 attributes (dates + name):");
console.log("  name:", a.name);
console.log("  created_at:", a["created-at"] ?? a.created_at ?? a.created);
console.log("  updated_at:", a["updated-at"] ?? a.updated_at);
console.log("  active:", a.active, "| url:", a.url);
console.log("\nbatch uploaded: 2026-07-27T12:26:14Z");
