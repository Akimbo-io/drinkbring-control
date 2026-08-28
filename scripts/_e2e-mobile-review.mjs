/**
 * Mobile pass for the review ledger + drawer (the „За одобрение" flow).
 * Seeds sessionStorage with rows across several groups, then screenshots the
 * new mobile CARD ledger and the full-screen drawer at 390px, and confirms the
 * table returns at 768px.
 *
 *   node --env-file=.env scripts/_e2e-mobile-review.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3005";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds");
  process.exit(1);
}

const IMG = (s) => `https://picsum.photos/seed/${s}/400`;

// A spread across every group so the ledger shows headers + each card variant.
const ROWS = [
  // changed: in shop, price drifted
  {
    id: "r-changed",
    name: "Уиски Аберлауър 10 г. 700мл. 40%",
    sku: "10001",
    category: "Уиски",
    categoryId: 200,
    price: 42,
    quantity: 5,
    live: { price: 47.5, qty: 8, productId: 111 },
    status: "pending",
    description: "",
    subheading: "",
  },
  // ready: has content + a flagged image
  {
    id: "r-ready",
    name: "Джин Бомбай Сафир 700мл. 47%",
    sku: "10002",
    category: "Джин",
    categoryId: 201,
    price: 28,
    status: "review",
    subheading: "Джин Бомбай Сафир 700 мл 47%",
    description:
      "Класически лондонски сух джин с десет ботанически съставки. Свеж, цитрусов и подходящ за коктейли.",
    imageStatus: "ready",
    imageSlots: { clean: IMG("clean"), scene: IMG("scene"), brand: IMG("brand") },
    imageIssues: { scene: "грешна бутилка на сцената" },
  },
  // new: plain new product (with a possible-duplicate signal)
  {
    id: "r-new1",
    name: "Водка Дебовна Милитари 700мл. 40%",
    sku: "10003",
    category: "Водка",
    categoryId: 202,
    price: 19.9,
    status: "pending",
    description: "",
    subheading: "",
    duplicate: {
      productId: 5371,
      name: "Водка Дебовна 700мл. 40%",
      price: 18,
      confidence: 0.61,
      tier: "likely",
      url: "https://drinkbring.com/product/x",
    },
  },
  {
    id: "r-new2",
    name: "Ликьор Мари Бризар Какао 700мл. 25%",
    sku: "10004",
    category: "Ликьор",
    categoryId: 203,
    price: 15.5,
    status: "pending",
    description: "",
    subheading: "",
  },
  // existing: in shop, nothing changed
  {
    id: "r-existing",
    name: "Ром Бакарди Карта Бланка 700мл. 37.5%",
    sku: "10005",
    category: "Ром",
    categoryId: 204,
    price: 16,
    quantity: 3,
    live: { price: 16, qty: 10, productId: 222 },
    status: "pending",
    description: "",
    subheading: "",
  },
  // created: already pushed
  {
    id: "r-created",
    name: "Текила Олмека Бланко 700мл. 38%",
    sku: "10006",
    category: "Текила",
    categoryId: 205,
    price: 24,
    status: "created",
    productId: 8548,
    description: "готово",
    subheading: "",
  },
];

const seed = (page) =>
  page.evaluate(
    ([rows]) =>
      sessionStorage.setItem(
        "drinkbring:sheet-review:v1",
        JSON.stringify({ kind: "state", rows, mapping: {}, fileName: "Оферта.xlsx" }),
      ),
    [ROWS],
  );

const closeDialogIfOpen = async (page) => {
  const open = await page.evaluate(() => !!document.querySelector("dialog[open]"));
  if (open) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
};

const pageOverflow = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
let fail = 0;

try {
  // --- login ----------------------------------------------------------------
  // Webpack dev hydrates slowly on first load; a submit that lands before the
  // onSubmit handler is wired does a native GET and never logs in. Re-fill and
  // re-click until the redirect actually happens.
  let loggedIn = false;
  for (let attempt = 1; attempt <= 5 && !loggedIn; attempt++) {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1200); // let React hydrate the form handler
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
    try {
      await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
      loggedIn = true;
    } catch {
      console.log(`   login attempt ${attempt} did not redirect, retrying…`);
    }
  }
  if (!loggedIn) throw new Error("login never redirected off /login");
  console.log("✅ logged in");

  // --- seed + load the review sheet -----------------------------------------
  await page.goto(`${BASE}/catalog/review`, { waitUntil: "domcontentloaded" });
  await seed(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  // The sheet auto-opens the first pending row on mount (once). Wait for that
  // drawer to actually appear (webpack dev compile is slow), THEN close it —
  // a fixed delay races the compile and leaves the drawer covering the ledger.
  await page.waitForSelector("dialog[open]", { timeout: 40000 }).catch(() => {});
  await page.keyboard.press("Escape");
  await page
    .waitForFunction(() => !document.querySelector("dialog[open]"), { timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(300);

  // --- 1. mobile ledger (390px) ---------------------------------------------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/mobile-ledger.png`, fullPage: true });
  console.log(`📸 ${OUT}/mobile-ledger.png`);
  // Viewport-only (no fullPage stitching, which re-paints fixed chrome over
  // content), scrolled to the first card, to check for real overlaps.
  await page.evaluate(() => window.scrollTo(0, 640));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/mobile-ledger-viewport.png` });
  console.log(`📸 ${OUT}/mobile-ledger-viewport.png`);

  const tableVisibleMobile = await page.evaluate(() => {
    const t = document.querySelector("table");
    if (!t) return false;
    return t.getBoundingClientRect().width > 0 && getComputedStyle(t.closest("div")).display !== "none";
  });
  const ovLedger = await pageOverflow(page);
  console.log(`   table shown at 390px: ${tableVisibleMobile} (want false)`);
  console.log(`   page horizontal overflow at 390px: ${ovLedger}px (want ~0)`);
  if (tableVisibleMobile) { console.log("❌ table still visible on mobile"); fail++; }
  if (ovLedger > 1) { console.log("❌ page scrolls horizontally on mobile"); fail++; }

  // --- 2. full-screen drawer (390px) ----------------------------------------
  // Open the first card's action (a new row → „Създай").
  await page.locator('div.sm\\:hidden button:has-text("Създай"), div.sm\\:hidden button:has-text("Прегледай")').first().click();
  await page.waitForSelector("dialog[open]", { timeout: 10000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/mobile-drawer.png` });
  console.log(`📸 ${OUT}/mobile-drawer.png`);

  const drawer = await page.evaluate(() => {
    const d = document.querySelector("dialog[open]");
    const r = d.getBoundingClientRect();
    // The pinned primary action lives in the footer.
    const btns = [...d.querySelectorAll("button")].filter((b) =>
      /Потвърди|Създай/.test(b.textContent || ""),
    );
    const primary = btns[btns.length - 1];
    const pr = primary?.getBoundingClientRect();
    const overWide = [...d.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().width > r.width + 1)
      .slice(0, 3)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`);
    return {
      dialogH: Math.round(r.height),
      winH: window.innerHeight,
      primaryText: primary?.textContent?.trim() ?? null,
      primaryBottom: pr ? Math.round(pr.bottom) : null,
      overWide,
    };
  });
  const fillsScreen = drawer.dialogH >= drawer.winH - 2;
  const footerReachable =
    drawer.primaryBottom != null && drawer.primaryBottom <= drawer.winH + 1;
  console.log(`   drawer height ${drawer.dialogH} vs viewport ${drawer.winH} → fills screen: ${fillsScreen}`);
  console.log(`   primary action „${drawer.primaryText}" bottom=${drawer.primaryBottom} (≤ ${drawer.winH} = reachable: ${footerReachable})`);
  if (!fillsScreen) { console.log("❌ drawer is not full-screen on mobile"); fail++; }
  if (!footerReachable) { console.log("❌ primary action footer is below the viewport"); fail++; }
  if (drawer.overWide.length) { console.log("❌ drawer content overflows:", drawer.overWide); fail++; }

  await closeDialogIfOpen(page);

  // --- 3. table returns at 768px --------------------------------------------
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(500);
  await closeDialogIfOpen(page);
  await page.screenshot({ path: `${OUT}/tablet-ledger.png`, fullPage: true });
  console.log(`📸 ${OUT}/tablet-ledger.png`);
  const tableVisible768 = await page.evaluate(() => {
    const t = document.querySelector("table");
    return !!t && t.getBoundingClientRect().width > 0;
  });
  const ov768 = await pageOverflow(page);
  console.log(`   table shown at 768px: ${tableVisible768} (want true), overflow ${ov768}px`);
  if (!tableVisible768) { console.log("❌ table missing at 768px"); fail++; }

  console.log(fail ? `\n❌ ${fail} check(s) failed` : "\n✅ all mobile checks passed");
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/mobile-error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
