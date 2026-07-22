#!/usr/bin/env node
/**
 * E2E for the async scene pipeline — the same three calls review-sheet.tsx
 * makes: fast slides (clean+brand) → scene-submit → scene-poll until ready.
 *
 *   node scripts/_e2e-image-async.mjs [port]
 *
 * Burns a few kie.ai credits + writes images to Supabase storage (the normal
 * cost of one real generation).
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}
const PORT = process.argv[2] ?? "3017";

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  { auth: { persistSession: false } },
);
const { data, error } = await sb.auth.signInWithPassword({
  email: process.env.DEV_LOGIN_EMAIL,
  password: process.env.DEV_LOGIN_PASSWORD,
});
if (error || !data.session) {
  console.error("login failed:", error?.message);
  process.exit(1);
}
const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
const key = `sb-${ref}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(data.session)).toString("base64url");
const MAX = 3180;
const cookie = (value.length <= MAX
  ? [`${key}=${value}`]
  : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) =>
      `${key}.${i}=${value.slice(i * MAX, (i + 1) * MAX)}`)
).join("; ");

const product = {
  name: "Ultimate Provence Rosé Côte de Provence",
  sku: "24346-e2e",
  category: "Розе",
};

async function call(payload) {
  const res = await fetch(`http://localhost:${PORT}/api/catalog/generate-images`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

console.log("1) fast slides (clean + brand)…");
let t0 = Date.now();
const a = await call({ product, productId: null, slides: ["clean", "brand"] });
console.log(`   HTTP ${a.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`   ok=${a.body.ok} clean=${!!a.body.slides?.clean} brand=${!!a.body.slides?.brand} warnings=${JSON.stringify(a.body.warnings)}`);
if (!a.body.ok) { console.error(a.body); process.exit(1); }

console.log("2) scene-submit…");
t0 = Date.now();
const sub = await call({ product, productId: null, mode: "scene-submit", sourceRef: a.body.refUsed });
console.log(`   HTTP ${sub.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s taskId=${sub.body.taskId}`);
if (!sub.body.ok || !sub.body.taskId) { console.error(sub.body); process.exit(1); }

console.log("3) scene-poll (~6s cadence, up to 8 min)…");
const started = Date.now();
for (let i = 0; i < 80; i++) {
  await new Promise((r) => setTimeout(r, 6000));
  const pd = await call({ product, productId: null, mode: "scene-poll", taskId: sub.body.taskId });
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  if (pd.status !== 200 || !pd.body.ok) {
    console.error(`   poll HTTP ${pd.status} at ${secs}s:`, pd.body);
    process.exit(1);
  }
  if (pd.body.status === "ready" && pd.body.url) {
    console.log(`   ✅ scene READY after ${secs}s`);
    console.log(`   scene url: ${pd.body.url}`);
    console.log(`\nAll three slides verified end-to-end.`);
    console.log(`clean: ${a.body.slides.clean}`);
    console.log(`brand: ${a.body.slides.brand}`);
    process.exit(0);
  }
  if (i % 5 === 4) console.log(`   … still pending at ${secs}s`);
}
console.error("   scene did not finish within the 8-minute poll budget");
process.exit(1);
