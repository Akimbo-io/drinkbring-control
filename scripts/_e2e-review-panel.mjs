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
  // The inputs are controlled, so a fill that lands before hydration gets wiped.
  // Fill, verify, refill — cheaper than guessing a hydration delay.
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
    // The panel is a native <dialog> opened on mount for the first pending row.
    await page.waitForSelector("dialog[open] >> text=Текст за магазина", { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/panel-${name}.png` });
    console.log(`✅ ${OUT}/panel-${name}.png`);
  }

  // Fields the drawer is now the ONLY place to edit (the table row is behind the
  // scrim), plus the SEO meta that mirrors the description until overridden.
  const fields = await page.evaluate(() => {
    const d = document.querySelector("dialog[open]");
    const val = (label) => {
      const l = [...d.querySelectorAll("label")].find((x) => x.textContent.trim().startsWith(label));
      return l?.querySelector("input,select,textarea")?.value ?? null;
    };
    return { sku: val("Код"), price: val("Цена"), seo: val("SEO описание"), title: val("Заглавие") };
  });
  console.table([fields]);
  if (!fields.price) throw new Error("Цена field missing/empty in the drawer");
  if (!fields.seo) throw new Error("SEO описание did not derive from the description");

  // SEO round-trip: typing makes it custom, clearing hands it back to the
  // description. Clearing must NOT leave a "" that claims to be hand-written
  // while create quietly ships the derived meta.
  const seoInput = page.locator('label:has-text("SEO описание") input');
  const seoNote = () => page.locator('text=/Собствен текст|Автоматично от описанието/').first().textContent();
  await seoInput.fill("Собствен SEO текст за теста");
  const custom = await seoNote();
  await seoInput.fill("");
  await page.waitForTimeout(200);
  const cleared = await seoInput.inputValue();
  const clearedNote = await seoNote();
  const seoOk =
    custom.includes("Собствен") && clearedNote.includes("Автоматично") && cleared === fields.seo;
  console.log(
    seoOk
      ? "✅ SEO field: custom → „Собствен текст“, cleared → back to the description"
      : `❌ SEO round-trip broken: custom="${custom}" cleared="${clearedNote}" value="${cleared.slice(0, 40)}"`,
  );
  if (!seoOk) process.exitCode = 1;

  // --- „Свързани продукти": the same-brand cross-links written on create -----
  // These are real siblings fetched from the mirror, so this also proves the
  // brand lookup resolves „Le Petit Balthazar" (filed under a house vendor).
  const related = page.locator('section:has-text("СВЪРЗАНИ ПРОДУКТИ")').last();
  await related.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  const cards = related.locator('label:has(input[type="checkbox"])');
  const nCards = await cards.count();
  const nTicked = await related.locator('input[type="checkbox"]:checked').count();
  await page.screenshot({ path: `${OUT}/panel-related.png` });
  console.log(`✅ ${OUT}/panel-related.png  (${nCards} candidates, ${nTicked} ticked)`);
  if (nCards === 0) {
    console.log("❌ no sibling candidates rendered");
    process.exitCode = 1;
  }
  // Six is CloudCart's ceiling and the number Frina links by hand. Over-ticking
  // would silently drop links, so the cap has to hold in the UI.
  if (nTicked > 6) {
    console.log(`❌ ${nTicked} ticked — the 6-link cap is not holding`);
    process.exitCode = 1;
  }
  // Unticking must be possible: the whole point is overriding a bad brand guess.
  if (nCards > 0) {
    await cards.first().locator("input").uncheck();
    await page.waitForTimeout(150);
    const after = await related.locator('input[type="checkbox"]:checked').count();
    if (after !== nTicked - 1) {
      console.log(`❌ untick did not register (${nTicked} → ${after})`);
      process.exitCode = 1;
    } else {
      console.log(`✅ untick works (${nTicked} → ${after} selected)`);
      await cards.first().locator("input").check();
    }
  }

  // Esc must close it — that's the whole reason for using a native <dialog>.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const stillOpen = await page.evaluate(() => !!document.querySelector("dialog[open]"));
  console.log(stillOpen ? "❌ Esc did not close the drawer" : "✅ Esc closes the drawer");
  if (stillOpen) process.exitCode = 1;

  // Reopen for the mobile pass. Must be the row's action BUTTON — the status
  // badge carries the same word „Прегледай" and a bare text= selector hits it.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.click('button:has-text("Прегледай")');
  await page.waitForSelector("dialog[open]", { timeout: 10000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/panel-mobile.png` });
  console.log(`✅ ${OUT}/panel-mobile.png`);

  // Nothing inside the drawer may be wider than the drawer. A grid track left
  // as implicit `auto` can't shrink below its content and blows this instantly.
  const overflow = await page.evaluate(() => {
    const d = document.querySelector("dialog[open]");
    const w = d.getBoundingClientRect().width;
    return [...d.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().width > w + 1)
      .slice(0, 4)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 50)}`);
  });
  if (overflow.length) {
    console.log("❌ overflows the drawer at 390px:", overflow);
    process.exitCode = 1;
  } else {
    console.log("✅ no horizontal overflow at 390px");
  }
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/panel-error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
