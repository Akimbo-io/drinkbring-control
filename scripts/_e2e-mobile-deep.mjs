/**
 * Deep mobile-flow verification at 390x844: drawer contents, blog edit modal
 * scrollability (the P0), catalog push modal width, review-sheet panel pinning
 * plus category select, competitors table column count. Read-only: never taps
 * confirm/generate/publish.
 *
 *   node --env-file=.env scripts/_e2e-mobile-deep.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3000";
const BASE = `http://localhost:${PORT}`;
const XLSX = "C:/Users/babas/Downloads/Оферта Вино.xlsx";
const OUT = new URL("../.uiverify/mobile", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const results = {};
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
});
const page = await ctx.newPage();

// login
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForSelector("#email", { timeout: 30000 });
await page.fill("#email", process.env.DEV_LOGIN_EMAIL);
await page.fill("#password", process.env.DEV_LOGIN_PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });

const vw = 390;
const rect = (l) => l.boundingBox();

// ---- 1. drawer: mode chip + jobs + credits --------------------------------
try {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.click('button[aria-label="Open menu"]');
  await page.waitForTimeout(700);
  const drawer = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    const txt = dlg ? dlg.innerText : "";
    return {
      found: !!dlg,
      hasMode: /НА ЖИВО|Тренировка|Режим/i.test(txt),
      hasCredits: /кредит|Баланс|остатък/i.test(txt),
      textHead: txt.slice(0, 120).replace(/\n/g, " | "),
    };
  });
  await page.screenshot({ path: `${OUT}/deep-drawer-390.png` });
  results.drawer = drawer;
  await page.keyboard.press("Escape");
} catch (e) {
  results.drawer = { error: e.message.slice(0, 150) };
}

// ---- 2. blog edit modal (the P0) ------------------------------------------
try {
  await page.goto(`${BASE}/blog`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(1500);
  const openBtn = page.locator("text=Прегледай и редактирай").first();
  await openBtn.scrollIntoViewIfNeeded();
  await openBtn.click();
  await page.waitForTimeout(1500);
  const save = page.locator('button:has-text("Запази")').first();
  const modalInfo = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    if (!dlg) return { found: false };
    // find a scrollable descendant (or the dialog itself)
    let scrollable = null;
    for (const el of [dlg, ...dlg.querySelectorAll("*")]) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 10) {
        scrollable = { cls: el.className.toString().slice(0, 80), extra: el.scrollHeight - el.clientHeight };
        break;
      }
    }
    const r = dlg.getBoundingClientRect();
    return { found: true, scrollable, rect: { w: Math.round(r.width), h: Math.round(r.height) } };
  });
  let saveReachable = false;
  let saveBox = null;
  if (await save.count()) {
    await save.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(400);
    saveBox = await rect(save);
    saveReachable = !!saveBox && saveBox.y >= 0 && saveBox.y + saveBox.height <= 844 && saveBox.x >= 0 && saveBox.x + saveBox.width <= vw;
  }
  await page.screenshot({ path: `${OUT}/deep-blog-modal-390.png` });
  results.blogModal = { ...modalInfo, saveReachable, saveBox };
  await page.keyboard.press("Escape");
} catch (e) {
  results.blogModal = { error: e.message.slice(0, 200) };
}

// ---- 3. catalog: push modal width -----------------------------------------
try {
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(1500);
  const pushTab = page.locator('a:has-text("За одобрение")').first();
  if (await pushTab.count()) {
    await pushTab.click();
    await page.waitForTimeout(1500);
  }
  const reviewBtn = page.locator('table button:has-text("Прегледай")').first();
  if (await reviewBtn.count()) {
    await reviewBtn.scrollIntoViewIfNeeded();
    await reviewBtn.click();
    await page.waitForTimeout(1200);
    const modal = await page.evaluate(() => {
      const ta = document.querySelector('[role="dialog"] textarea, .fixed textarea');
      const panel = ta ? ta.closest('[class*="max-w"]') : null;
      const arrows = [...document.querySelectorAll('button[aria-label*="родукт"], button[aria-label*="Предишен"], button[aria-label*="Следващ"]')]
        .map((b) => ({ label: b.getAttribute("aria-label"), visible: b.getBoundingClientRect().width > 0 }));
      return {
        taWidth: ta ? Math.round(ta.getBoundingClientRect().width) : null,
        panelWidth: panel ? Math.round(panel.getBoundingClientRect().width) : null,
        arrows,
      };
    });
    await page.screenshot({ path: `${OUT}/deep-push-modal-390.png` });
    results.pushModal = modal;
    await page.keyboard.press("Escape");
  } else {
    results.pushModal = { note: "no rows in За качване stage" };
  }
} catch (e) {
  results.pushModal = { error: e.message.slice(0, 150) };
}

// ---- 4. review sheet: upload + panel pinning + category on mobile ---------
try {
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector('input[accept=".xls,.xlsx"]', { timeout: 20000 });
  await page.setInputFiles('input[accept=".xls,.xlsx"]', XLSX);
  await page.waitForURL("**/catalog/review", { timeout: 45000 });
  await page.waitForTimeout(2500);
  // first row auto-expands; measure the expanded panel
  const panel = await page.evaluate(() => {
    const tds = [...document.querySelectorAll("td[colspan]")];
    const td = tds.find((t) => t.getBoundingClientRect().height > 100);
    if (!td) return { found: false };
    const inner = td.firstElementChild;
    const r = (inner ?? td).getBoundingClientRect();
    const txt = td.innerText;
    const confirm = [...td.querySelectorAll("button")].find((b) => /Потвърди/.test(b.textContent));
    const cr = confirm ? confirm.getBoundingClientRect() : null;
    return {
      found: true,
      panelLeft: Math.round(r.left),
      panelRight: Math.round(r.right),
      panelWidth: Math.round(r.width),
      hasCategoryControl: /категория/i.test(txt),
      confirmRect: cr ? { x: Math.round(cr.x), right: Math.round(cr.right), w: Math.round(cr.width) } : null,
      pageHScroll: Math.max(0, (document.scrollingElement?.scrollWidth ?? 0) - window.innerWidth),
    };
  });
  await page.screenshot({ path: `${OUT}/deep-review-390.png`, fullPage: false });
  results.reviewSheet = panel;
} catch (e) {
  results.reviewSheet = { error: e.message.slice(0, 200) };
}

// ---- 5. competitors: visible column count ---------------------------------
try {
  await page.goto(`${BASE}/competitors`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(2000);
  const cols = await page.evaluate(() => {
    const ths = [...document.querySelectorAll("table thead th")];
    const visible = ths.filter((t) => t.getBoundingClientRect().width > 0);
    return { total: ths.length, visible: visible.length, labels: visible.map((t) => t.innerText.trim().slice(0, 14)) };
  });
  await page.screenshot({ path: `${OUT}/deep-competitors-390.png` });
  results.competitors = cols;
} catch (e) {
  results.competitors = { error: e.message.slice(0, 150) };
}

await browser.close();
console.log(JSON.stringify(results, null, 1));
