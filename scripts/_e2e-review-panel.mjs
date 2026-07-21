/**
 * Visual check of the /catalog/review per-row panel WITHOUT an upload or any AI
 * call: seeds sessionStorage["drinkbring:sheet-review:v1"] with hand-made rows
 * (empty / filled / generating) and screenshots each state.
 *
 *   node --env-file=.env scripts/_e2e-review-panel.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3017";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds");
  process.exit(1);
}

const SPECS = "Регион: Pays D'OC · Държава: Франция · Сорт грозде: Merlot · Реколта: 2024 · Обем: 0,75 л · Алкохол: 11%";
const DUP = {
  productId: 5371,
  name: "Червено вино Le Petit Balthazar Merlot 750мл. 11%",
  price: 6.6,
  confidence: 0.47,
  tier: "possible",
  url: "https://drinkbring.com/product/x",
};

const row = (over) => ({
  id: "r0",
  name: "Червено вино Le Petit Balthazar Merlot 750мл. 11%",
  sku: "24294",
  category: "Вино",
  categoryId: 100,
  price: 7,
  specs: SPECS,
  duplicate: DUP,
  alternatives: [],
  status: "pending",
  description: "",
  subheading: "",
  ...over,
});

const STATES = {
  // 1. fresh row: nothing generated yet — the state in the user's screenshot
  empty: [row({ id: "r0" })],
  // 2. text written, images mid-flight
  working: [
    row({
      id: "r0",
      status: "review",
      subheading: "Червено вино Льо Пти Балтазар Мерло 750 мл 11%",
      description:
        "Мерло от Pays d'OC, реколта 2024. Наливa се тъмнорубинено, с аромат на зряла слива, черница и лек намек за какао. В устата е закръглено и меко, с кадифени танини и дълъг плодов финал. Поднесете го при 16 до 18 градуса към телешко на скара, зрели сирена или паста с доматен сос.",
      imageStatus: "generating",
      imageSlots: { clean: "https://picsum.photos/seed/clean/400", brand: "https://picsum.photos/seed/brand/400" },
    }),
  ],
  // 3. everything ready, about to create
  ready: [
    row({
      id: "r0",
      status: "review",
      subheading: "Червено вино Льо Пти Балтазар Мерло 750 мл 11%",
      description:
        "Мерло от Pays d'OC, реколта 2024. Наливa се тъмнорубинено, с аромат на зряла слива, черница и лек намек за какао. В устата е закръглено и меко, с кадифени танини и дълъг плодов финал.",
      imageStatus: "ready",
      imageSlots: {
        clean: "https://picsum.photos/seed/clean/400",
        scene: "https://picsum.photos/seed/scene/400",
        brand: "https://picsum.photos/seed/brand/400",
      },
    }),
  ],
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
const page = await ctx.newPage();

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  console.log("logged in");

  for (const [name, rows] of Object.entries(STATES)) {
    await page.goto(`${BASE}/catalog/review`, { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ([rows]) =>
        sessionStorage.setItem(
          "drinkbring:sheet-review:v1",
          JSON.stringify({ kind: "state", rows, mapping: {}, fileName: "Оферта Вино.xlsx" }),
        ),
      [rows],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("text=Текст за магазина", { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/panel-${name}.png`, fullPage: true });
    console.log(`✅ ${OUT}/panel-${name}.png`);
  }

  // mobile pass on the richest state
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/panel-mobile.png`, fullPage: true });
  console.log(`✅ ${OUT}/panel-mobile.png`);
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/panel-error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
