import { chromium } from "playwright";
const ROOT = "C:/Users/babas/OneDrive/Documents/Coding/Alcohol/docs/redesign/compare";
const b = await chromium.launch({ headless: true });
const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(String(e)));
await p.goto(`file:///${ROOT}/report.html`, { waitUntil: "networkidle" });
await p.waitForTimeout(800);

// initial counter
const c0 = await p.locator("#counter").textContent();

// pick two non-keep actions in different tabs
await p.locator('input[name="login__2"][value="redesign-to-mockup"]').first().check().catch(() => {});
await p.locator('input[name="settings__1"][value="add-from-mockup"]').first().check().catch(() => {});
const c1 = await p.locator("#counter").textContent();

// test the "only differences" filter
await p.locator("#onlyDiff").check();
const visibleRows = await p.locator("tbody tr[data-tab]:visible").count();
const allRows = await p.locator("tbody tr[data-tab]").count();
await p.locator("#onlyDiff").uncheck();

// export and read the markdown
await p.locator(".exportbar button").click();
await p.waitForTimeout(300);
const md = await p.locator("#out").inputValue();

await b.close();
console.log("pageerrors:", errs.length ? errs : "none");
console.log("counter initial:", JSON.stringify(c0));
console.log("counter after 2 picks:", JSON.stringify(c1));
console.log(`filter: ${visibleRows}/${allRows} rows visible with 'only differences'`);
console.log("--- exported markdown (first 1200 chars) ---");
console.log(md.slice(0, 1200));
