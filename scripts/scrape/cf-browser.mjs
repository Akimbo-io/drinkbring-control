/**
 * Shared Playwright helpers for Cloudflare-protected sites
 * (whiskystore.bg, meik98.bg).
 *
 * Strategy: one-time human assist. The user runs the cookie-capture script
 * once for each shop; a real headed Chromium opens, they sit through the CF
 * challenge naturally, then storageState (cookies + localStorage) is saved
 * to .cf-state/<shop>.json. Subsequent scrapes reuse that state — CF lets
 * the cleared session through for ~hours to a day.
 *
 * When state expires CF will redirect to "Just a moment..." again; the
 * scraper detects that title and exits with a clear message asking the
 * user to re-run the capture.
 */
import { chromium } from "patchright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const STATE_DIR = path.join(REPO_ROOT, ".cf-state");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export function statePathFor(shopId) {
  return path.join(STATE_DIR, `${shopId}.json`);
}

export function hasStoredState(shopId) {
  return fs.existsSync(statePathFor(shopId));
}

/**
 * Open a fresh browser session using the persisted state. The caller gets
 * a Playwright `page`. Caller is responsible for closing the returned
 * browser when done.
 */
export async function openSession(shopId, opts = {}) {
  const statePath = statePathFor(shopId);
  if (!fs.existsSync(statePath)) {
    throw new Error(
      `no CF state for ${shopId} — run: node scripts/capture-cf-state.mjs ${shopId}`,
    );
  }
  const browser = await chromium.launch({
    headless: opts.headless ?? true,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    storageState: statePath,
    userAgent: UA,
    locale: "bg-BG",
    timezoneId: "Europe/Sofia",
    viewport: { width: 1366, height: 768 },
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });
  const page = await context.newPage();
  return { browser, context, page };
}

/**
 * Wait for either a real page (CF passed through) or detect a renewed
 * challenge. Returns true if real, false if still challenged. The caller
 * should bail and ask the user to re-capture when this returns false.
 */
export async function waitForPastChallenge(page, opts = {}) {
  const timeout = opts.timeoutMs ?? 12_000;
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const title = await page.title();
    if (!/just a moment|един момент/i.test(title)) return true;
    await page.waitForTimeout(800);
  }
  return false;
}

/** Save current context's storageState back to disk (call after a session
 *  that may have refreshed cf_clearance cookies, before closing). */
export async function saveState(context, shopId) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  await context.storageState({ path: statePathFor(shopId) });
}

export { STATE_DIR };
