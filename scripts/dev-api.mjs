#!/usr/bin/env node
/**
 * Call an auth-gated dashboard API route against the local dev server as a
 * logged-in user — useful for smoke-testing routes without a browser.
 *
 *   node scripts/dev-api.mjs POST /api/blog/keywords '{"seed":"уиски"}'
 *   node scripts/dev-api.mjs PATCH /api/blog/3 '{"status":"in_review"}'
 *
 * Signs in with DEV_LOGIN_EMAIL / DEV_LOGIN_PASSWORD from .env (the local dev
 * account), then forges the @supabase/ssr auth cookie ("base64-" + base64url
 * JSON session, chunked at 3180 chars) the middleware expects.
 */
import { readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// --- load env (no dotenv dependency). Try .env, fall back to .env.local. ---
for (const name of [".env", ".env.local"]) {
  const u = new URL(`../${name}`, import.meta.url);
  if (!existsSync(u)) continue;
  for (const line of readFileSync(u, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
  break;
}

let [method = "GET", path = "/", bodyArg] = process.argv.slice(2);
// "@file.json" reads the body from a file (curl-style) — dodges shell quoting.
if (bodyArg?.startsWith("@")) bodyArg = readFileSync(bodyArg.slice(1), "utf8");
const BASE = process.env.DEV_API_BASE ?? "http://localhost:3000";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const email = process.env.DEV_LOGIN_EMAIL;
const password = process.env.DEV_LOGIN_PASSWORD;
if (!url || !anon || !email || !password) {
  console.error("missing NEXT_PUBLIC_SUPABASE_URL / ANON_KEY / DEV_LOGIN_EMAIL / DEV_LOGIN_PASSWORD in .env");
  process.exit(1);
}

const sb = createClient(url, anon, { auth: { persistSession: false } });
const { data, error } = await sb.auth.signInWithPassword({ email, password });
if (error || !data.session) {
  console.error("login failed:", error?.message);
  process.exit(1);
}

const ref = new URL(url).hostname.split(".")[0];
const key = `sb-${ref}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(data.session)).toString("base64url");
const MAX = 3180;
const cookies =
  value.length <= MAX
    ? [`${key}=${value}`]
    : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) =>
        `${key}.${i}=${value.slice(i * MAX, (i + 1) * MAX)}`,
      );

const res = await fetch(BASE + path, {
  method,
  headers: {
    cookie: cookies.join("; "),
    ...(bodyArg ? { "content-type": "application/json" } : {}),
  },
  body: bodyArg ?? undefined,
});
const text = await res.text();
console.error(`HTTP ${res.status}`);
if (process.env.DEV_API_RAW === "1") {
  console.log(text);
} else {
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2).slice(0, 4000));
  } catch {
    console.log(text.slice(0, 1000));
  }
}
process.exit(res.ok ? 0 : 1);
