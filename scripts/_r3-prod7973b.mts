import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getProduct } = await import("../src/lib/cloudcart");
const res:any = await getProduct(7973);
console.log("keys:", Object.keys(res));
console.log("product keys:", res.product ? Object.keys(res.product) : "no product");
const a = res.product?.attributes ?? {};
console.log("attribute keys:", Object.keys(a));
console.log("date-ish:", Object.fromEntries(Object.entries(a).filter(([k])=>/date|created|updated|time/i.test(k))));
console.log("name-ish:", Object.fromEntries(Object.entries(a).filter(([k])=>/name|title|url/i.test(k))));
