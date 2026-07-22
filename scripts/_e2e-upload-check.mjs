#!/usr/bin/env node
/**
 * E2E: upload a real sheet to the local dev server as a logged-in user and
 * verify the review payload carries (a) duplicate flags, (b) prefilled КОД
 * (SKU) continuing the live CloudCart sequence, (c) parsed categories.
 *
 *   node scripts/_e2e-upload-check.mjs <path-to-xls> [port]
 *
 * Read-only against CloudCart (one GET for the SKU probe inside the route);
 * writes nothing but an activity_events "upload" row — same as any real upload.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const FILE = process.argv[2];
const PORT = process.argv[3] ?? "3005";
if (!FILE) {
  console.error("usage: node scripts/_e2e-upload-check.mjs <sheet.xls> [port]");
  process.exit(1);
}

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

const form = new FormData();
form.append("file", new Blob([readFileSync(FILE)]), basename(FILE));
const t0 = Date.now();
const res = await fetch(`http://localhost:${PORT}/api/catalog/upload-sheet`, {
  method: "POST",
  headers: { cookie },
  body: form,
});
const body = await res.json();
console.log(`HTTP ${res.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${basename(FILE)}`);
if (!res.ok) {
  console.error(body);
  process.exit(1);
}

const rows = body.rows ?? [];
const withSku = rows.filter((r) => r.sku).length;
const dupLikely = rows.filter((r) => r.duplicate?.tier === "likely").length;
const dupPossible = rows.filter((r) => r.duplicate?.tier === "possible").length;
const skus = rows.map((r) => r.sku).filter(Boolean);
console.log(`rows: ${rows.length} | with КОД: ${withSku} | dup likely: ${dupLikely} | dup possible: ${dupPossible}`);
console.log(`КОД range: ${skus[0]} … ${skus[skus.length - 1]}`);
console.log("sample rows:");
for (const r of rows.slice(0, 5)) {
  console.log(
    `  · ${String(r.sku).padEnd(6)} ${r.name?.slice(0, 44).padEnd(46)} cat=${JSON.stringify(r.category)} dup=${r.duplicate ? `${r.duplicate.tier}(${r.duplicate.confidence.toFixed(2)})` : "—"}`,
  );
}
