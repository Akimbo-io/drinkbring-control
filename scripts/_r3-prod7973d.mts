import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getProduct } = await import("../src/lib/cloudcart");
const res:any = await getProduct(7973);
const a = res.data?.attributes ?? {};
console.log("name:", a.name);
console.log("date_added:", a.date_added);
console.log("date_modified:", a.date_modified);
console.log("publish_date:", a.publish_date);
console.log("imported:", a.imported, "| app_import:", a.app_import, "| draft:", a.draft);
console.log("xml_import_id:", a.xml_import_id, "| xml_import_name:", a.xml_import_name);
console.log("\nbatch uploaded: 2026-07-27 12:26 UTC");
