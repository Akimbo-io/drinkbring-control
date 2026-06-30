/**
 * Backfill a draft's cover by calling the prod image route as the dev user.
 *   node scripts/_backfill-cover.mjs 11 12
 * Signs in with DEV_LOGIN_* and forges the @supabase/ssr cookie the route expects.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const BASE = "https://drinkbring-dashboard.vercel.app";
const ids = process.argv.slice(2).map(Number).filter(Boolean);
if (!ids.length) { console.error("usage: node scripts/_backfill-cover.mjs <id> [id...]"); process.exit(1); }

// CRLF-safe .env load
const env = {};
for (const raw of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = raw.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const url = env.NEXT_PUBLIC_SUPABASE_URL, anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const email = env.DEV_LOGIN_EMAIL, password = env.DEV_LOGIN_PASSWORD;

const sb = createClient(url, anon, { auth: { persistSession: false } });
const { data, error } = await sb.auth.signInWithPassword({ email, password });
if (error || !data.session) { console.error("login failed:", error?.message); process.exit(1); }
console.log(`logged in as ${email}`);

const ref = new URL(url).hostname.split(".")[0];
const key = `sb-${ref}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(data.session)).toString("base64url");
const MAX = 3180;
const cookieHeader = (value.length <= MAX
  ? [`${key}=${value}`]
  : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) => `${key}.${i}=${value.slice(i*MAX,(i+1)*MAX)}`)
).join("; ");

for (const id of ids) {
  const target = `${BASE}/api/blog/${id}/image`;
  console.log(`\n→ POST ${target}`);
  const t0 = Date.now();
  try {
    const res = await fetch(target, { method: "POST", headers: { cookie: cookieHeader } });
    const txt = await res.text();
    console.log(`  HTTP ${res.status}  (${((Date.now()-t0)/1000).toFixed(0)}s)`);
    try { const j = JSON.parse(txt); console.log("  ", JSON.stringify(j).slice(0, 500)); }
    catch { console.log("  ", txt.slice(0, 300)); }
  } catch (e) {
    console.log(`  FETCH ERROR after ${((Date.now()-t0)/1000).toFixed(0)}s:`, e.cause?.message || e.message);
  }
}
