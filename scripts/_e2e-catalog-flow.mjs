/**
 * Regression test for the four catalog-upload complaints. Exits non-zero on any
 * failure. No CloudCart write, no AI call, no paid API.
 *
 *   node --env-file=.env scripts/_e2e-catalog-flow.mjs [port]
 *
 * 1. an upload lands in „За одобрение" (and is removed again at the end)
 * 2. the edit popup does NOT open by itself
 * 3. a row whose images are generating reads „Прегледай", not „Създай"
 * 4. closing the expanded image keeps the product panel open (3 close paths)
 */
import { chromium } from "playwright";
import fs from "node:fs";

const PORT = process.argv[2] ?? "3017";
const BASE = `http://localhost:${PORT}`;
const EMAIL = process.env.DEV_LOGIN_EMAIL;
const PASS = process.env.DEV_LOGIN_PASSWORD;
if (!EMAIL || !PASS) {
  console.error("missing DEV_LOGIN creds (run with --env-file=.env)");
  process.exit(1);
}

const SAMPLE = "docs/samples/Тестови продукти DrinkBring.xlsx";
// Obvious name so a batch left behind by a crashed run is unmistakable.
const UPLOAD_AS = "TEST-АВТОМАТИЧЕН-ТЕСТ.xlsx";

let failures = 0;
const check = (ok, msg, detail = "") => {
  console.log(`   ${ok ? "✅" : "❌"} ${msg}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

// Local data URIs: no network, deterministic.
const img = (c) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${c}"/></svg>`)}`;

const row = (over) => ({
  id: "r0",
  name: "Червено вино Le Petit Balthazar Merlot 750мл. 11%",
  sku: "24294",
  category: "Вино",
  categoryId: 100,
  price: 7,
  status: "pending",
  description: "",
  subheading: "",
  ...over,
});

const READY = {
  status: "review",
  description: "Мерло от Pays d'OC, реколта 2024.",
  imageStatus: "ready",
  imageSlots: { clean: img("teal"), scene: img("sienna"), brand: img("navy") },
};

// Write the store from a page that does NOT mount ReviewSheet: on /catalog/review
// the component's own save effect would clobber the seed right after we wrote it.
const seed = async (page, rows) => {
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    ([rows]) =>
      sessionStorage.setItem(
        "drinkbring:sheet-review:v1",
        JSON.stringify({ kind: "state", rows, mapping: {}, fileName: "Оферта Вино.xlsx" }),
      ),
    [rows],
  );
  await page.goto(`${BASE}/catalog/review`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
};

/** The batch's state as stored on the server — the authoritative answer to
 *  „was my edit actually saved?" (the ledger renders the name in an <input>, so
 *  reading the DOM would prove nothing). Read-only. */
const savedState = async (id) => {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/catalog_review_batches?id=eq.${id}&select=state`,
    {
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
    },
  );
  const rows = await res.json().catch(() => []);
  return JSON.stringify(rows?.[0]?.state ?? null);
};

const openDialogs = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("dialog[open]")].map(
      (d) => d.getAttribute("aria-label") ?? "(no label)",
    ),
  );

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
const page = await ctx.newPage();
let batchId = null;

try {
  /* ---- log in ------------------------------------------------------------ */
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  for (let i = 0; i < 12; i++) {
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
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 40000 });
  console.log("logged in\n");

  /* ---- 1. an upload lands in „За одобрение" ----------------------------- */
  console.log("── 1. upload creates a „За одобрение“ batch ─────────────────");
  const b64 = fs.readFileSync(SAMPLE).toString("base64");
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  const up = await page.evaluate(
    async ([b64, name]) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append("file", new File([bin], name), name);
      const res = await fetch("/api/catalog/upload-sheet", { method: "POST", body: fd });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    [b64, UPLOAD_AS],
  );
  check(up.status === 200, `upload returned HTTP ${up.status}`);
  batchId = up.body?.batchId ?? null;
  check(!!batchId, "upload returned a batchId", batchId ?? "null");
  check(up.body?.rows?.length === 8, `parsed ${up.body?.rows?.length} rows (expected 8)`);

  if (batchId) {
    await page.goto(`${BASE}/catalog/queue`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    const inQueue = await page.evaluate((n) => document.body.innerText.includes(n), UPLOAD_AS);
    check(inQueue, "the uploaded file is listed in „За одобрение“");

    /* ---- 2. opening the batch must NOT auto-open the edit popup --------- */
    console.log('\n── 2. the edit popup does not open by itself ────────────────');
    await page.goto(`${BASE}/catalog/queue/${batchId}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    const auto = await openDialogs(page);
    check(auto.length === 0, "no dialog open on arrival", JSON.stringify(auto));
    const rowsShown = await page.locator('button:has-text("Създай"), button:has-text("Прегледай")').count();
    check(rowsShown >= 8, `the product list is visible (${rowsShown} row buttons)`);
  }

  /* ---- 2b. an edit survives leaving the screen immediately -------------- */
  if (batchId) {
    console.log("\n── 2b. an edit is saved even if you leave at once ───────────");
    const MARK = "ТЕСТ-ЗАПАЗВАНЕ-42";
    await page.goto(`${BASE}/catalog/queue/${batchId}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    await page.locator('button:has-text("Създай")').first().click();
    await page.waitForSelector("dialog[open]", { timeout: 15000 });
    await page.waitForTimeout(600);
    const title = page.locator('dialog[open] label:has-text("Заглавие") input').first();
    await title.fill(MARK);
    // Leave INSIDE the 700 ms debounce window — this is what used to lose the edit.
    // Esc first because the modal (correctly) blocks the rest of the page.
    await page.keyboard.press("Escape");
    await page.locator('a:has-text("Към списъка")').first().click();
    await page.waitForURL((u) => u.pathname === "/catalog/queue", { timeout: 15000 });
    await page.waitForTimeout(1500);
    check((await savedState(batchId)).includes(MARK), "in-app navigation kept the edit", MARK);
    await page.goto(`${BASE}/catalog/queue/${batchId}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);

    // Same again, but leaving by a HARD navigation (refresh / closing the tab),
    // which unloads the page instead of unmounting the component.
    const MARK2 = "ТЕСТ-ЗАПАЗВАНЕ-99";
    await page.locator('button:has-text("Прегледай"), button:has-text("Създай")').first().click();
    await page.waitForSelector("dialog[open]", { timeout: 15000 });
    await page.waitForTimeout(600);
    await page.locator('dialog[open] label:has-text("Заглавие") input').first().fill(MARK2);
    await page.goto(`${BASE}/catalog/queue`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
    check((await savedState(batchId)).includes(MARK2), "leaving the page entirely kept the edit", MARK2);
  }

  /* ---- 3. the row button while images are generating -------------------- */
  console.log("\n── 3. row button while images generate ──────────────────────");
  await seed(page, [row({ imageStatus: "generating" })]);
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((b) => b.textContent.trim())
      .filter((t) => /^(Създай|Прегледай|Поправи)$/.test(t)),
  );
  check(
    labels.length > 0 && !labels.includes("Създай"),
    "reads „Прегледай“ mid-generation",
    JSON.stringify(labels),
  );

  /* ---- 4. closing the expanded image keeps the panel open --------------- */
  console.log("\n── 4. closing the expanded image keeps the panel open ───────");
  for (const [name, close] of [
    // Scope to the LIGHTBOX dialog — the product panel header carries a „Затвори"
    // button of its own, and clicking that one would prove nothing.
    [
      "Затвори button",
      // The lightbox's button lives in the <figcaption> under the big image.
      () => page.locator('dialog[open] figure button:has-text("Затвори")').first().click(),
    ],
    ["Escape", () => page.keyboard.press("Escape")],
    ["backdrop click", () => page.mouse.click(20, 20)],
  ]) {
    await seed(page, [row(READY)]);
    await page.click('button:has-text("Прегледай")');
    await page.waitForTimeout(700);
    await page.locator('dialog[open] button[title*="виж голяма"]').first().click();
    await page.waitForTimeout(700);
    const during = await openDialogs(page);
    if (during.length !== 2) {
      check(false, `${name}: lightbox did not open`, JSON.stringify(during));
      continue;
    }
    await close();
    await page.waitForTimeout(800);
    const after = await openDialogs(page);
    check(
      after.length === 1 && after[0] === "Преглед на продукта",
      `${name}: panel survived`,
      JSON.stringify(after),
    );
  }
} catch (e) {
  console.error("ERROR:", e.message);
  failures++;
} finally {
  /* ---- cleanup: remove the batch this test created ---------------------- */
  if (batchId) {
    try {
      const del = await page.evaluate(
        async (id) => (await fetch(`/api/catalog/review-batches/${id}`, { method: "DELETE" })).status,
        batchId,
      );
      console.log(`\ncleanup: deleted test batch ${batchId} (HTTP ${del})`);
      if (del !== 200 && del !== 204) failures++;
    } catch (e) {
      console.error(`cleanup FAILED for batch ${batchId} — delete it by hand:`, e.message);
      failures++;
    }
  }
  await browser.close();
  console.log(failures === 0 ? "\n✅ all checks passed" : `\n❌ ${failures} check(s) failed`);
  process.exitCode = failures === 0 ? 0 : 1;
}
