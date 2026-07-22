/**
 * Visual check of the redesigned /blog edit modal: logs in, opens the first
 * article card, and asserts that Бриф + SEO are BOTH visible without scrolling
 * the config rail, and that the „Пренапиши с AI" panel replaced the raw-HTML box.
 *
 *   node --env-file=.env scripts/_e2e-blog-modal.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3021";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds");
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();

async function openModal() {
  await page.goto(`${BASE}/blog`, { waitUntil: "domcontentloaded" });
  // Article cards are buttons that wrap the title <h3>; the topbar/account
  // menu triggers don't, so this avoids them.
  await page.waitForSelector("button:has(h3)", { timeout: 60000 });
  await page.locator("button:has(h3)").first().click();
  await page.waitForSelector('[role="dialog"] >> text=Бриф', { timeout: 20000 });
  await page.waitForTimeout(1200);
}

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  for (let i = 0; i < 10; i++) {
    await page.fill("#email", EMAIL);
    await page.fill("#password", PASS);
    const ok = await page.evaluate(
      ([e, p]) =>
        document.querySelector("#email")?.value === e &&
        document.querySelector("#password")?.value === p,
      [EMAIL, PASS],
    );
    if (ok) break;
    await page.waitForTimeout(400);
  }
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  console.log("✅ logged in");

  // ---- endpoint wiring (no AI spend): empty + over-long instructions must 400 ----
  const api = await page.evaluate(async () => {
    const post = async (instructions) => {
      const r = await fetch("/api/blog/3/revise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instructions }),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };
    return { empty: await post(""), long: await post("х".repeat(2100)) };
  });
  const apiOk = api.empty.status === 400 && api.long.status === 400;
  console.log(
    apiOk
      ? `✅ /revise wired: empty→400 „${api.empty.body.error}", over-long→400`
      : `❌ /revise wiring: ${JSON.stringify(api)}`,
  );
  if (!apiOk) process.exitCode = 1;

  // ---- desktop 1500 ----
  await openModal();
  await page.screenshot({ path: `${OUT}/blog-modal-1500.png` });
  console.log(`✅ ${OUT}/blog-modal-1500.png`);

  const checks = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    const seen = (t) =>
      [...dlg.querySelectorAll("*")].some(
        (el) => el.children.length === 0 && el.textContent.trim() === t,
      );
    // the config rail is the @container column holding Бриф + SEO
    const rail = [...dlg.querySelectorAll("div")].find((el) =>
      el.className.includes("@container"),
    );
    const railScrolls = rail ? rail.scrollHeight > rail.clientHeight + 2 : null;
    // are both card headers within the rail's visible box?
    const inView = (label) => {
      const el = [...dlg.querySelectorAll("p")].find(
        (p) => p.textContent.trim() === label,
      );
      if (!el || !rail) return false;
      const r = el.getBoundingClientRect();
      const rr = rail.getBoundingClientRect();
      return r.top >= rr.top - 1 && r.bottom <= rr.bottom + 1;
    };
    const wide = dlg.getBoundingClientRect().width;
    const overflow = [...dlg.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().width > wide + 1)
      .slice(0, 3)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`);
    return {
      hasBrief: seen("Бриф"),
      hasSeo: seen("SEO"),
      hasRewrite: seen("Пренапиши с AI"),
      hasOldHtmlBox: seen("Разширено: HTML на статията"),
      railScrolls,
      briefInView: inView("Бриф"),
      seoInView: inView("SEO"),
      rewriteInView: seen("Пренапиши с AI"),
      overflow,
    };
  });
  console.table([checks]);

  const pass =
    checks.hasBrief &&
    checks.hasSeo &&
    checks.hasRewrite &&
    !checks.hasOldHtmlBox &&
    checks.railScrolls === false &&
    checks.briefInView &&
    checks.seoInView &&
    checks.overflow.length === 0;
  console.log(pass ? "✅ layout assertions PASS" : "❌ layout assertions FAIL");
  if (!pass) process.exitCode = 1;

  // ---- a narrower desktop (1280) to confirm the 2-col still holds ----
  await page.keyboard.press("Escape").catch(() => {});
  await page.setViewportSize({ width: 1280, height: 900 });
  await openModal();
  await page.screenshot({ path: `${OUT}/blog-modal-1280.png` });
  console.log(`✅ ${OUT}/blog-modal-1280.png`);

  // ---- mobile 390 (stacked; should not overflow horizontally) ----
  await page.keyboard.press("Escape").catch(() => {});
  await page.setViewportSize({ width: 390, height: 850 });
  await openModal();
  await page.screenshot({ path: `${OUT}/blog-modal-390.png`, fullPage: false });
  const mob = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    const w = dlg.getBoundingClientRect().width;
    return [...dlg.querySelectorAll("*")].filter(
      (el) => el.getBoundingClientRect().width > w + 1,
    ).length;
  });
  console.log(mob === 0 ? "✅ no horizontal overflow at 390px" : `❌ ${mob} overflow at 390px`);
  if (mob !== 0) process.exitCode = 1;
  console.log(`✅ ${OUT}/blog-modal-390.png`);
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/blog-modal-error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
