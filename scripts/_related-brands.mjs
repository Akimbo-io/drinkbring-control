#!/usr/bin/env node
/**
 * Brand detection check for the „Свързани продукти" panel, against LIVE data.
 *
 * The sibling lookup used to pick "the longest distinctive token of the product
 * name", which chose „червено" out of „Червено вино Tagaro Gravita…" and would
 * have cross-linked unrelated red wines. It now derives the brand with
 * extractBrandName. This asserts the brand it settles on, per product.
 *
 * Needs the dev server running.  node scripts/_related-brands.mjs
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

const BASE = process.env.DEV_API_BASE ?? "http://localhost:3000";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const sb = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});
const { data, error } = await sb.auth.signInWithPassword({
  email: process.env.DEV_LOGIN_EMAIL,
  password: process.env.DEV_LOGIN_PASSWORD,
});
if (error || !data.session) {
  console.error("login failed:", error?.message);
  process.exit(1);
}
const ref = new URL(url).hostname.split(".")[0];
const cookie = `sb-${ref}-auth-token=base64-${Buffer.from(
  JSON.stringify(data.session),
).toString("base64url")}`;

/**
 * [product name, brand it must settle on, a word every sibling must contain].
 * The third field is the real guard: it catches a fuzzy match that crossed into
 * another producer. It differs from the brand when the shop files the wine under
 * a house vendor („Le Petit Balthazar" lives under „Pierrick Harrang Wine").
 * `null` brand = the shop has nothing to link, and must return nothing rather
 * than reaching for a loose match.
 */
const CASES = [
  ["Червено вино Tagaro Gravita Black Rosso Puglia 750ml. 15%", "Tagaro", "Tagaro"],
  ["Джин Bombay Sapphire 700 ml 40%", "Bombay Sapphire", "Bombay"],
  ["Уиски Monkey Shoulder 700 ml 40%", "Monkey Shoulder", "Monkey"],
  ["Уиски Chivas Regal 12 години 700мл 40%", "Chivas Regal", "Chivas"],
  ["Бяло вино Le Petit Balthazar Viognier & Sauvignon blanc 750ml", "Le Petit Balthazar", null],
  // Not stocked at all — the honest answer is an empty list, not a near-miss.
  ["Бира Каменица 500 ml", null, null],
  // One brand_name in the mirror is a comma-list, "Baileys, Cadbury, Lir,
  // Guiness, Famous Grouse", covering 47 unrelated products — and every Guinness
  // item in the shop is CHOCOLATE filed under it. Without the comma guard a
  // fuzzy %Guinness% would link a beer to Baileys truffles and Famous Grouse.
  // Nothing is the right answer here.
  ["Бира Guinness Draught 440 ml", null, null],
];

let bad = 0;
for (const [name, want, everySibling] of CASES) {
  const res = await fetch(`${BASE}/api/catalog/related-products?name=${encodeURIComponent(name)}`, {
    headers: { cookie },
  });
  const d = await res.json().catch(() => ({}));
  const got = d.brand ?? null;
  const sibs = d.siblings ?? [];
  const problems = [];

  if (want === null) {
    if (sibs.length > 0) problems.push(`expected NO siblings, got ${sibs.length}`);
  } else {
    if ((got ?? "").toLowerCase() !== want.toLowerCase()) problems.push(`brand ${got} != ${want}`);
    if (sibs.length === 0) problems.push("no siblings found");
  }
  // A mixed set means the dominant-vendor filter let a fuzzy match through.
  if (everySibling) {
    const stray = sibs.filter((s) => !s.name.toLowerCase().includes(everySibling.toLowerCase()));
    if (stray.length) problems.push(`${stray.length} stray: ${stray[0].name.slice(0, 50)}`);
  }

  if (problems.length) bad++;
  console.log(
    `${problems.length ? "FAIL" : "OK  "}  ${name.slice(0, 44).padEnd(46)} brand=${String(got).padEnd(20)} ${String(sibs.length).padStart(2)} siblings`,
  );
  for (const p of problems) console.log(`        ⚠ ${p}`);
}
console.log(bad === 0 ? "\nall cases correct" : `\n${bad} FAILED`);
process.exit(bad === 0 ? 0 : 1);
