import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");
const sb = getSupabaseAdminClient()!;
const key="catalog/_review/r2-scene-4-current.png";
await sb.storage.from("media").upload(key, fs.readFileSync(".out/scene-r2/4-old.png"), {contentType:"image/png",upsert:true});
console.log(`${sb.storage.from("media").getPublicUrl(key).data.publicUrl}?v=${Date.now()}`);
