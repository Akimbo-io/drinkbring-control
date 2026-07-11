/**
 * Visual + interaction e2e of the /catalog competitor price lookup: login, type
 * a MISSPELLED query, assert the fuzzy results + autocomplete dropdown work, and
 * that picking a suggestion (keyboard) narrows the search.
 *
 *   node --env-file=.env scripts/_e2e-competitor-search.mjs [port]
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3000";
const BASE = `http://localhost:${PORT}`;
const OUT = new URL("../.uiverify", import.meta.url).pathname.replace(/^\/(\w):/, "$1:");
fs.mkdirSync(OUT, { recursive: true });

const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) { console.error("missing DEV_LOGIN creds"); process.exit(1); }

const INPUT = 'input[aria-label="Търси напитка при конкурентите"]';
const LIST = "#competitor-suggest-list";
const fail = (m) => { console.error("FAIL:", m); process.exitCode = 1; };

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASS);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25000 });
  console.log("✓ logged in");

  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(INPUT, { timeout: 15000 });

  // Type a MISSPELLING — exact-substring search would find ~nothing real.
  await page.click(INPUT);
  await page.locator(INPUT).pressSequentially("maccalan", { delay: 40 });
  console.log("✓ typed misspelling 'maccalan'");

  // Fuzzy results should load and contain the correctly-spelled brand.
  await page.waitForFunction(
    () => /Macallan/i.test(document.body.innerText) && /оферт/.test(document.body.innerText),
    { timeout: 15000 },
  );
  console.log("✓ fuzzy results show 'Macallan' offers (typo tolerated)");

  // Autocomplete dropdown should appear with clean suggestions.
  await page.waitForSelector(`${LIST} li[role="option"]`, { timeout: 10000 });
  const suggestions = await page.$$eval(`${LIST} li[role="option"]`, (els) =>
    els.map((e) => e.textContent.trim()),
  );
  console.log("✓ dropdown suggestions:", JSON.stringify(suggestions.slice(0, 5)));
  if (!suggestions.some((s) => /Macallan/i.test(s))) fail("no Macallan suggestion in dropdown");

  await page.screenshot({ path: `${OUT}/competitor-dropdown.png` });

  // Keyboard: ArrowDown highlights the first option, Enter selects it.
  await page.focus(INPUT);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  const val = await page.$eval(INPUT, (el) => el.value);
  const dropdownGone = (await page.$(`${LIST}`)) === null;
  console.log(`✓ picked suggestion → input="${val}", dropdown closed=${dropdownGone}`);
  if (!/Macallan/i.test(val)) fail("input not set to a Macallan suggestion after Enter");

  // Results still present after narrowing.
  const stillHasResults = await page.evaluate(() => /Macallan/i.test(document.body.innerText));
  if (!stillHasResults) fail("results disappeared after selecting a suggestion");
  await page.screenshot({ path: `${OUT}/competitor-after-select.png` });

  // Broader web search, click the button and assert the section resolves. This
  // hits the live web, so it is best-effort: we assert the section RENDERS a
  // terminal state (results, empty, or a friendly error), not a specific count.
  const webBtn = page.getByRole("button", { name: "Търси в уеб" });
  if (await webBtn.count()) {
    await webBtn.first().click();
    console.log("✓ clicked 'Търси в уеб'");
    await page
      .waitForFunction(() => !/Търсене в уеб/.test(document.body.innerText), {
        timeout: 30000,
      })
      .catch(() => {});
    const resolved = await page.evaluate(() =>
      /Още от уеб|Нищо не намерихме в уеб|временно недостъпно|се провали/.test(
        document.body.innerText,
      ),
    );
    if (!resolved) fail("web-search section did not resolve to a terminal state");
    else console.log("✓ web-search section resolved");
    await page.screenshot({ path: `${OUT}/competitor-web.png` });
  } else {
    fail("'Търси в уеб' button not found after a tracked search");
  }

  if (process.exitCode === 1) console.error("✗ one or more assertions FAILED");
  else console.log("✓✓ ALL PASS — screenshots in", OUT);
} catch (e) {
  console.error("ERROR:", e.message);
  await page.screenshot({ path: `${OUT}/competitor-error.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
