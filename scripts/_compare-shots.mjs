/**
 * Screenshot both sides of the redesign comparison at one fixed viewport:
 *   - every docs/redesign/final/*.html mockup (file://, light "Хартия" kit)
 *   - the matching live route on the running dev server (after dev login)
 *
 * Output → docs/redesign/compare/shots/{mockup,real}-<name>.png
 * Run: node --env-file=.env scripts/_compare-shots.mjs
 *
 * No writes to CloudCart / Supabase — pure navigation + screenshots.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const ROOT = "C:/Users/babas/OneDrive/Documents/Coding/Alcohol";
const FINAL = `${ROOT}/docs/redesign/final`;
const OUT = `${ROOT}/docs/redesign/compare/shots`;
const BASE = "http://localhost:3000";
const VIEW = { width: 1440, height: 900 };

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;

fs.mkdirSync(OUT, { recursive: true });
const log = (m) => console.log(m);

// name → [mockup file, live route]. route=null → mockup only; route="@login" → logged-out.
const TABS = [
  ["login", "login.html", "@login"],
  ["pulse", "pulse.html", "/"],
  ["catalog", "catalog.html", "/catalog"],
  ["competitors", "competitors.html", "/competitors"],
  ["premium-directions", "premium-directions.html", null],
  ["social", "social.html", "/social"],
  ["studio", "studio.html", "/studio"],
  ["digest", "digest.html", "/digest"],
  ["log", "log.html", "/log"],
  ["settings", "settings.html", "/settings"],
];

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
const page = await ctx.newPage();

async function settle(ms = 1300) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

// 1) MOCKUPS — file:// render, no server needed.
for (const [name, file] of TABS) {
  const fp = path.join(FINAL, file);
  if (!fs.existsSync(fp)) {
    log(`mockup MISSING: ${file}`);
    continue;
  }
  try {
    await page.goto(`file:///${fp}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/mockup-${name}.png`, fullPage: true });
    log(`mockup ✓ ${name}`);
  } catch (e) {
    log(`mockup ✗ ${name}: ${e.message}`);
  }
}

// 2) LIVE /login (logged-out) before we authenticate.
try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await settle(900);
  await page.screenshot({ path: `${OUT}/real-login.png`, fullPage: true });
  log("real ✓ login");
} catch (e) {
  log(`real ✗ login: ${e.message}`);
}

// 3) Authenticate.
let authed = false;
if (EMAIL && PASS) {
  try {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.fill("#email", EMAIL);
    await page.fill("#password", PASS);
    await page.click('button[type="submit"]');
    await page
      .waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 })
      .catch(() => {});
    authed = !page.url().includes("/login");
    log(authed ? `logged in → ${page.url()}` : "LOGIN FAILED");
  } catch (e) {
    log(`login error: ${e.message}`);
  }
} else {
  log("no DEV_LOGIN creds — skipping live authed pages");
}

// 4) LIVE authed routes.
if (authed) {
  for (const [name, , route] of TABS) {
    if (!route || route === "@login") continue;
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      await settle();
      await page.screenshot({ path: `${OUT}/real-${name}.png`, fullPage: true });
      log(`real ✓ ${name}`);
    } catch (e) {
      log(`real ✗ ${name}: ${e.message}`);
      await page.screenshot({ path: `${OUT}/real-${name}-ERROR.png` }).catch(() => {});
    }
  }
}

await browser.close();

// Manifest of what we captured, for the next step.
const files = fs.readdirSync(OUT).filter((f) => f.endsWith(".png"));
fs.writeFileSync(`${OUT}/_manifest.json`, JSON.stringify(files, null, 2));
log(`\ndone — ${files.length} screenshots in ${OUT}`);
