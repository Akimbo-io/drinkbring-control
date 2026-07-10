/**
 * Mobile usability sweep: login, walk every dashboard route at phone/tablet
 * viewports, measure horizontal overflow + tiny touch targets + iOS-zoom
 * inputs, screenshot everything.
 *
 *   node --env-file=.env scripts/_e2e-mobile-audit.mjs [port]
 *
 * Output: .uiverify/mobile/<route>-<width>.png + .uiverify/mobile-audit.json
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3000";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify/mobile", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds");
  process.exit(1);
}

const ROUTES = [
  "/",
  "/catalog",
  "/blog",
  "/competitors",
  "/social",
  "/studio",
  "/digest",
  "/log",
  "/credits",
  "/settings",
];
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 320, height: 680 },
  { width: 768, height: 1024 },
];

/** Runs inside the page: find mobile-hostile facts. */
function inspect() {
  const vw = window.innerWidth;
  const sig = (el) => {
    const cls = typeof el.className === "string" ? el.className : "";
    return `${el.tagName.toLowerCase()}.${cls.split(/\s+/).filter(Boolean).slice(0, 4).join(".")}`;
  };
  const txt = (el) => (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);

  // 1. page-level horizontal scroll
  const doc = document.scrollingElement || document.documentElement;
  const hScroll = doc.scrollWidth - vw;

  // 2. elements poking past the viewport (dedupe by class signature)
  const offenders = [];
  const seen = new Set();
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      // skip if an ancestor scroll-container clips it (overflow-x handled)
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { clipped = true; break; }
        p = p.parentElement;
      }
      if (clipped) continue;
      const k = sig(el);
      if (seen.has(k)) continue;
      seen.add(k);
      offenders.push({ sig: k, text: txt(el), right: Math.round(r.right), left: Math.round(r.left) });
      if (offenders.length >= 12) break;
    }
  }

  // 3. tiny touch targets (visible interactive elements under 38px either way)
  const small = [];
  const seenSmall = new Set();
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch], [role=checkbox], [role=menuitem]';
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none") continue;
    if (r.height < 32 || (r.width < 32 && r.height < 44)) {
      const k = sig(el);
      if (seenSmall.has(k)) continue;
      seenSmall.add(k);
      small.push({ sig: k, text: txt(el), w: Math.round(r.width), h: Math.round(r.height) });
      if (small.length >= 20) break;
    }
  }

  // 4. inputs that trigger iOS zoom (font-size < 16px)
  const zoom = [];
  const seenZoom = new Set();
  for (const el of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const fs2 = parseFloat(getComputedStyle(el).fontSize);
    if (fs2 < 16) {
      const k = sig(el);
      if (seenZoom.has(k)) continue;
      seenZoom.add(k);
      zoom.push({ sig: k, px: fs2 });
      if (zoom.length >= 10) break;
    }
  }

  return { hScroll: Math.max(0, Math.round(hScroll)), offenders, small, zoom };
}

const browser = await chromium.launch({ headless: true });
const report = {};

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: vp,
    isMobile: vp.width < 700,
    hasTouch: vp.width < 700,
    deviceScaleFactor: 2,
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

  // login (fresh per context)
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#email", { timeout: 30000 });
  await page.screenshot({ path: `${OUT}/login-${vp.width}.png` });
  const loginProbe = await page.evaluate(inspect);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });

  const routes = {};
  routes["/login"] = { ...loginProbe, errors: [] };
  for (const route of ROUTES) {
    errors.length = 0;
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
      await page.waitForTimeout(800);
      const data = await page.evaluate(inspect);
      const slug = route === "/" ? "home" : route.slice(1).replace(/\//g, "-");
      await page.screenshot({ path: `${OUT}/${slug}-${vp.width}.png`, fullPage: true }).catch(async () => {
        await page.screenshot({ path: `${OUT}/${slug}-${vp.width}.png` });
      });
      routes[route] = { ...data, errors: [...errors] };
    } catch (e) {
      routes[route] = { error: String(e.message).slice(0, 200) };
    }
  }

  // mobile-nav interaction probe (phone widths only)
  if (vp.width < 700) {
    try {
      await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForTimeout(1000);
      const burger = page.locator('button[aria-label="Open menu"]');
      const visible = await burger.isVisible().catch(() => false);
      if (visible) {
        await burger.click();
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${OUT}/nav-open-${vp.width}.png` });
        const navData = await page.evaluate(inspect);
        routes["nav-sheet"] = navData;
      } else {
        routes["nav-sheet"] = { error: "hamburger not visible at " + vp.width };
      }
    } catch (e) {
      routes["nav-sheet"] = { error: String(e.message).slice(0, 150) };
    }
  }

  report[vp.width] = routes;
  await ctx.close();
}

await browser.close();
fs.writeFileSync(`${OUT}/../mobile-audit.json`, JSON.stringify(report, null, 2));

// compact console summary
for (const [w, routes] of Object.entries(report)) {
  console.log(`\n=== ${w}px ===`);
  for (const [route, d] of Object.entries(routes)) {
    if (d.error) { console.log(`${route}: ERROR ${d.error}`); continue; }
    const flags = [];
    if (d.hScroll > 0) flags.push(`HSCROLL +${d.hScroll}px`);
    if (d.offenders.length) flags.push(`${d.offenders.length} overflow els`);
    if (d.small.length) flags.push(`${d.small.length} tiny targets`);
    if (d.zoom.length) flags.push(`${d.zoom.length} zoom inputs`);
    if (d.errors?.length) flags.push(`${d.errors.length} JS errors`);
    console.log(`${route}: ${flags.length ? flags.join(" | ") : "clean"}`);
  }
}
console.log(`\nreport → ${OUT}/../mobile-audit.json`);
