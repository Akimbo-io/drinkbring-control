#!/usr/bin/env node
/**
 * Capture Cloudflare-cleared browser state for a CF-protected shop.
 *
 * Usage:
 *   node scripts/capture-cf-state.mjs whiskystore
 *   node scripts/capture-cf-state.mjs meik98
 *
 * Opens a real (headed) Chromium window. You sit through the CF challenge
 * normally — click the Turnstile checkbox if needed, wait for the homepage
 * to actually appear. Then press ENTER in the terminal. The cookies +
 * localStorage are saved to .cf-state/<shop>.json (gitignored). Adapters
 * reuse that state for headless scraping until CF expires it (~24h).
 *
 * Re-run any time the scraper reports a renewed challenge.
 */
import process from "node:process";
import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "patchright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const STATE_DIR = path.join(REPO_ROOT, ".cf-state");

const TARGETS = {
  whiskystore: "https://www.whiskystore.bg/",
  meik98:      "https://meik98.bg/",
};

const shopId = process.argv[2];
if (!shopId || !TARGETS[shopId]) {
  console.error("Usage: node scripts/capture-cf-state.mjs <shop>");
  console.error(`Known shops: ${Object.keys(TARGETS).join(", ")}`);
  process.exit(1);
}

const url = TARGETS[shopId];
fs.mkdirSync(STATE_DIR, { recursive: true });
const statePath = path.join(STATE_DIR, `${shopId}.json`);

console.log(`▶ opening ${url} — solve the Cloudflare challenge in the window`);
console.log(`  When the homepage is fully loaded, press ENTER here to save state.`);

const browser = await chromium.launch({
  headless: false,
  args: ["--disable-blink-features=AutomationControlled"],
});
const context = await browser.newContext({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  locale: "bg-BG",
  timezoneId: "Europe/Sofia",
  viewport: { width: 1366, height: 768 },
});
await context.addInitScript(() => {
  Object.defineProperty(navigator, "webdriver", { get: () => undefined });
});

const page = await context.newPage();
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
await new Promise((resolve) => rl.question("\n  Press ENTER when through... ", resolve));
rl.close();

const title = await page.title();
if (/just a moment|един момент/i.test(title)) {
  console.error(`✗ still on CF challenge — try again after letting it complete`);
  await browser.close();
  process.exit(2);
}

await context.storageState({ path: statePath });
console.log(`✅ state saved to ${statePath}`);
console.log(`   page title: "${title}"`);
await browser.close();
