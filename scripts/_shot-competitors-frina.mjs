import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const env = Object.fromEntries(
  readFileSync(".env", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const { data, error } = await sb.auth.signInWithPassword({ email: env.DEV_LOGIN_EMAIL, password: env.DEV_LOGIN_PASSWORD });
if (error) { console.error("login:", error.message); process.exit(1); }
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
const key = `sb-${ref}-auth-token`;
const value = "base64-" + Buffer.from(JSON.stringify(data.session)).toString("base64url");
const MAX = 3180;
const cookies = (value.length <= MAX
  ? [{ name: key, value }]
  : Array.from({ length: Math.ceil(value.length / MAX) }, (_, i) => ({ name: `${key}.${i}`, value: value.slice(i * MAX, (i + 1) * MAX) }))
).map((c) => ({ ...c, domain: "localhost", path: "/" }));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.context().addCookies(cookies);
console.log("loading /competitors (first compile can take a while)…");
await page.goto("http://localhost:3031/competitors", { waitUntil: "networkidle", timeout: 480000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: ".out/competitors-frina.png", fullPage: false });
// table close-up
const table = page.locator("table").first();
if (await table.count()) await table.screenshot({ path: ".out/competitors-table.png" });
console.log("✅ screenshots in .out/");
await browser.close();
