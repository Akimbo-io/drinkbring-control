import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const { findVariantsBySku } = await import("../src/lib/cloudcart");
const sb = getSupabaseAdminClient()!;
const { data } = await sb.from("catalog_review_batches").select("state, created_at, updated_at").eq("id","2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c").single();
const rows=(data as any).state.rows;
const withLive = rows.filter((r:any)=>r.live!=null).length;
const liveUndef = rows.filter((r:any)=>r.live===undefined).length;
const dupFlagged = rows.filter((r:any)=>r.duplicate).length;
console.log("batch created:", (data as any).created_at, "| updated:", (data as any).updated_at);
console.log("rows:", rows.length, "| live!=null:", withLive, "| live===undefined:", liveUndef, "| duplicate-flagged:", dupFlagged);
// Was product 7973 (Ardbeg Wee Beastie code 23484) existing? check live now
const now = await findVariantsBySku("23484");
console.log("\nCloudCart NOW for code 23484:", JSON.stringify(now));
