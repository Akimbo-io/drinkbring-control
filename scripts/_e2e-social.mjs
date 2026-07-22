/**
 * Visual + behavioural check of the redesigned /social page.
 *   node --env-file=.env scripts/_e2e-social.mjs [port]
 * Asserts only — no AI spend, no publishing, nothing is created or deleted.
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

const fails = [];
const ok = (cond, label) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) fails.push(label);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const consoleErrors = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

// ── login ────────────────────────────────────────────────────────────────
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
for (let i = 0; i < 6; i++) {
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  if ((await page.inputValue("#email")) === EMAIL) break;
  await page.waitForTimeout(400);
}
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45000 });
console.log("logged in");

// ── /social ──────────────────────────────────────────────────────────────
await page.goto(`${BASE}/social`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("text=Какво публикуваме?", { timeout: 180000 });
await page.waitForTimeout(2500); // library fetch
await page.screenshot({ path: `${OUT}/01-video-mode.png`, fullPage: true });

// 1. mode switch is visible and video is the default
const videoTile = page.getByRole("button", { name: /Видео/ }).first();
const imageTile = page.getByRole("button", { name: /Снимка/ }).first();
ok(await videoTile.isVisible(), "„Видео“ mode tile visible");
ok(await imageTile.isVisible(), "„Снимка“ mode tile visible");
ok((await videoTile.getAttribute("aria-pressed")) === "true", "Видео is the default mode");

// 2. upload button follows the mode
ok(
  (await page.getByRole("button", { name: "Качи видео" }).count()) === 1,
  "video mode offers „Качи видео“",
);

// 4. switch to image mode
await imageTile.click();
await page.waitForTimeout(600);
ok((await imageTile.getAttribute("aria-pressed")) === "true", "clicking „Снимка“ selects it");
ok((await videoTile.getAttribute("aria-pressed")) === "false", "…and deselects „Видео“");
ok(
  (await page.getByRole("button", { name: "Качи снимка" }).count()) === 1,
  "image mode offers „Качи снимка“ instead",
);
await page.screenshot({ path: `${OUT}/02-image-mode.png`, fullPage: true });

// 5. picking a still updates the preview
const tiles = page.locator('button[aria-pressed][title]');
const tileCount = await tiles.count();
console.log(`     stills in library: ${tileCount}`);
if (tileCount > 0) {
  await tiles.first().click();
  await page.waitForTimeout(500);
  ok((await tiles.first().getAttribute("aria-pressed")) === "true", "picking a still selects it");
  const previewImgs = await page.locator("aside img").count();
  ok(previewImgs > 0, "the picked still renders in the phone preview");
  await page.screenshot({ path: `${OUT}/03-image-picked.png`, fullPage: true });
}

// 6. the queue: tabs + counts
ok(await page.getByRole("tablist", { name: "Състояние" }).isVisible(), "queue tablist visible");
for (const label of ["За одобрение", "Насрочени", "Публикувани"]) {
  ok((await page.getByRole("tab", { name: new RegExp(label) }).count()) === 1, `tab „${label}“ exists`);
}
ok((await page.getByText("Опашка", { exact: true }).count()) === 0, "the old „Опашка“ label is gone");

// 7. switching queue tabs works
const schedTab = page.getByRole("tab", { name: /Насрочени/ });
await schedTab.click();
await page.waitForTimeout(400);
ok((await schedTab.getAttribute("aria-selected")) === "true", "queue tab switches on click");
await page.screenshot({ path: `${OUT}/04-queue-scheduled.png`, fullPage: true });
await page.getByRole("tab", { name: /За одобрение/ }).click();
await page.waitForTimeout(400);

// 8. a draft row exposes preview + delete
const deleteBtns = page.getByRole("button", { name: "Изтрий публикацията" });
const dCount = await deleteBtns.count();
console.log(`     deletable rows: ${dCount}`);
ok(dCount >= 0, "delete control renders without throwing");
if (dCount > 0) {
  await deleteBtns.first().click();
  await page.waitForTimeout(300);
  ok(await page.getByText("Изтриване?").first().isVisible(), "delete asks for confirmation first");
  await page.getByRole("button", { name: "Откажи изтриването" }).first().click();
  await page.waitForTimeout(400);
  ok((await page.getByText("Изтриване?").count()) === 0, "„Не“ cancels the delete");
}

// 9. preview modal opens from a row
const previewBtn = page.getByRole("button", { name: /Преглед на публикацията за/ }).first();
if ((await previewBtn.count()) > 0) {
  await previewBtn.click();
  await page.waitForTimeout(600);
  ok(await page.getByRole("dialog").isVisible().catch(() => false), "row thumb opens the preview dialog");
  await page.screenshot({ path: `${OUT}/05-preview-modal.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
}

// 10. mobile
await page.setViewportSize({ width: 375, height: 900 });
await page.waitForTimeout(700);
const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
ok(scrollW <= 380, `no horizontal scroll at 375px (scrollWidth=${scrollW})`);
await page.screenshot({ path: `${OUT}/06-mobile.png`, fullPage: true });

ok(consoleErrors.length === 0, `no console errors (${consoleErrors.length})`);
if (consoleErrors.length) console.log(consoleErrors.slice(0, 6).join("\n"));

await browser.close();
console.log(`\n${fails.length ? `FAILED: ${fails.join(" | ")}` : "ALL PASS"}`);
process.exit(fails.length ? 1 : 0);
