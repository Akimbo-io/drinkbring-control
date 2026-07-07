/**
 * E2E of the direct sidebar mode toggle, as a THROWAWAY OWNER on the local dev
 * server: click chip → live (verify UI + DB) → click again → training.
 * Cleans up the user afterwards. Ends with live_mode = false, verified.
 *
 *   node --env-file=.env scripts/_e2e-toggle-direct.mjs [port]
 */
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3021";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const EMAIL = "e2e-owner-toggle@drinkbring.dev";
const PASS = crypto.randomBytes(18).toString("base64url");

const liveModeInDb = async () => {
  const { data } = await admin.from("app_settings").select("value").eq("key", "live_mode").single();
  return data?.value?.enabled === true;
};

const { data: created, error: cErr } = await admin.auth.admin.createUser({
  email: EMAIL, password: PASS, email_confirm: true,
});
if (cErr) { console.error("createUser:", cErr.message); process.exit(1); }
const uid = created.user.id;
await admin.from("profiles").upsert(
  { user_id: uid, display_name: "e2e toggle check", role: "owner", active: true },
  { onConflict: "user_id" },
);
console.log("① throwaway owner created");

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
let failures = 0;

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
  await page.waitForTimeout(800);
  console.log("② logged in");

  const chip = page.locator('button[role="switch"][aria-label^="Режим"]');
  if ((await chip.count()) !== 1) throw new Error("owner toggle button not found in sidebar");
  console.log("③ chip is a real switch for the owner, hint:", JSON.stringify((await chip.textContent())?.replace(/\s+/g, " ").trim()));

  // — flip ON —
  await chip.click();
  await page.waitForSelector('button[role="switch"][aria-checked="true"]', { timeout: 15000 });
  await page.waitForTimeout(700);
  const dbOn = await liveModeInDb();
  await page.screenshot({ path: `${OUT}/toggle-live.png` });
  console.log(`④ clicked → UI=На живо, DB live_mode=${dbOn}`);
  if (!dbOn) failures++;

  // — flip OFF —
  await chip.click();
  await page.waitForSelector('button[role="switch"][aria-checked="false"]', { timeout: 15000 });
  await page.waitForTimeout(700);
  const dbOff = await liveModeInDb();
  await page.screenshot({ path: `${OUT}/toggle-training.png` });
  console.log(`⑤ clicked again → UI=Тренировка, DB live_mode=${dbOff}`);
  if (dbOff) failures++;
} catch (e) {
  console.error("TEST ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/toggle-error.png` }).catch(() => {});
  failures++;
} finally {
  await browser.close();
  // Safety net: whatever happened, leave the dashboard in TRAINING mode.
  if (await liveModeInDb()) {
    await admin.from("app_settings").update({ value: { enabled: false } }).eq("key", "live_mode");
    console.log("⚠ safety net: forced live_mode back to false");
  }
  await admin.from("profiles").delete().eq("user_id", uid);
  await admin.auth.admin.deleteUser(uid);
  console.log("⑥ cleanup done, final DB live_mode =", await liveModeInDb());
}
console.log(failures ? `\n${failures} FAILURES` : "\nDIRECT TOGGLE OK");
process.exit(failures ? 1 : 0);
