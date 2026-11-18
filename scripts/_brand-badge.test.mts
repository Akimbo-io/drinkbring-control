/**
 * The Марка slide must never carry the DrinkBring badge.
 *
 * Its whole subject is the PRODUCER's mark, so stamping ours in the corner reads
 * as two competing logos on one plate. The studio and scene slides already carry
 * the shop badge, so the set is branded without it.
 *
 * This regressed once: the badge was removed, then #59 consolidated the three
 * badge call sites into one `drawBadge` helper and re-added it to all three —
 * including this slide. A behavioural test on the one exported compositor would
 * NOT have caught that, because two of the three brand paths are module-private
 * (the typographic fallback card, and the gpt-image-2 brand-mark extraction).
 * So the primary check here is source-level over the whole module, which covers
 * every path at once and fails the moment a badge call reappears anywhere in it.
 *
 * Run: npx tsx --test scripts/_brand-badge.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeBrandSlide } from "../src/lib/brand-logo";
import { BADGE_DIAMETER, BADGE_GAP } from "../src/lib/badge";

const SRC = path.join(process.cwd(), "src/lib/brand-logo.ts");

test("no brand path stamps the shop badge", () => {
  const src = fs.readFileSync(SRC, "utf8");
  // Strip comments — the file explains WHY there's no badge, and those words
  // must not trip the check.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const banned of ["drawBadge", "drinkbring-logo.png"]) {
    assert.ok(
      !code.includes(banned),
      `brand-logo.ts references ${banned} — the Марка slide must not carry the shop badge`,
    );
  }
});

test("the composed brand slide's badge corner is empty", async () => {
  // A stand-in producer logo: dark mark on transparent, nowhere near the corner.
  const logo = createCanvas(400, 400);
  const lctx = logo.getContext("2d");
  lctx.fillStyle = "#1c1b19";
  lctx.fillRect(60, 150, 280, 100);

  const img = await loadImage(await composeBrandSlide(logo.toBuffer("image/png")));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;

  // The exact box drawBadge would occupy, derived from the badge module so a
  // future geometry change can't quietly move the test's goalposts.
  const short = Math.min(img.width, img.height);
  const size = Math.round(short * BADGE_DIAMETER);
  const gap = Math.round(short * BADGE_GAP);
  const x0 = img.width - size - gap;
  const y0 = img.height - size - gap;

  // The badge artwork is a dark disc with orange counters. The plate behind it
  // is a warm off-white, so ANY dark ink in that box means a badge got stamped.
  let ink = 0;
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size; x++) {
      const i = (y * img.width + x) * 4;
      if (d[i + 3] > 12 && Math.max(d[i], d[i + 1], d[i + 2]) < 110) ink++;
    }
  }
  assert.equal(ink, 0, `${ink} dark px in the badge corner — the brand slide is carrying a badge`);
});
