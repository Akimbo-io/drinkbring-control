import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getProduct } = await import("../src/lib/cloudcart");
const res:any = await getProduct(7973);
const a = res.data?.attributes ?? {};
console.log("attr keys:", Object.keys(a).join(", "));
console.log("\nname:", a.name);
console.log("created:", a["created-at"]);
console.log("updated:", a["updated-at"]);
console.log("active:", a.active);
