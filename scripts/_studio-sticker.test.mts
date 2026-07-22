/**
 * A promo overlay scraped in with the source photo must not hijack the layout.
 *
 * Real case: the Bio Balthazar source carried another shop's "MIX & MATCH
 * 3 BOTTLES -10%" sticker in the upper-left. composeCleanStudio measured the
 * union of every opaque blob, so the box spanned sticker→bottle: the fit shrank
 * the bottle and pushed it to the right edge of a half-empty frame.
 *
 * The rule under test: blobs that FLOAT (their base well above the product's
 * base) are dropped; blobs that share the floor (a gift tube beside the bottle)
 * are kept.
 *
 * Run: npx tsx --test scripts/_studio-sticker.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeCleanStudio } from "../src/lib/catalog-images";
import { BADGE_DIAMETER, BADGE_GAP } from "../src/lib/badge";

const SIZE = 1254;

/** Horizontal centre of gravity of all non-white ink, in 0..1 of the frame. */
async function inkCentreX(buf: Buffer): Promise<number> {
  const img = await loadImage(buf);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.min(d[i], d[i + 1], d[i + 2]) < 200) {
        sum += x;
        n++;
      }
    }
  }
  assert.ok(n > 0, "expected some ink in the composed slide");
  return sum / n / img.width;
}

/**
 * Count strongly-red pixels OUTSIDE the bottom-right badge corner. The
 * DrinkBring badge is itself orange-red and is stamped on every studio slide,
 * so a naive whole-frame scan always reports red and proves nothing.
 */
async function stickerRedPx(buf: Buffer): Promise<number> {
  const img = await loadImage(buf);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  // Derive the badge's box from the badge module, never a hardcoded fraction:
  // #59 grew the mark from 13% to 26.8% to match the shop's own photos, and a
  // pinned 0.78 cutoff silently started counting badge pixels as "sticker".
  const short = Math.min(img.width, img.height);
  const badgeX = img.width - short * (BADGE_DIAMETER + BADGE_GAP) - 2;
  const badgeY = img.height - short * (BADGE_DIAMETER + BADGE_GAP) - 2;
  let n = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (x >= badgeX && y >= badgeY) continue;
      const i = (y * img.width + x) * 4;
      if (d[i] > 170 && d[i + 1] < 80 && d[i + 2] < 80) n++;
    }
  }
  return n;
}

/** A dark "bottle" standing on the floor, plus optional extras. */
function source(opts: { sticker?: boolean; tube?: boolean }): Buffer {
  const W = 800;
  const H = 800;
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  // bottle: right of centre, base on the floor line at y=700
  ctx.fillStyle = "#2b1a12";
  ctx.fillRect(430, 180, 120, 520);
  if (opts.tube) {
    // gift tube: shorter, SAME floor — must be kept
    ctx.fillStyle = "#5a4632";
    ctx.fillRect(300, 430, 90, 270);
  }
  if (opts.sticker) {
    // promo sticker: upper-left, floating far above the floor — must be dropped
    ctx.fillStyle = "#d81f1f";
    ctx.fillRect(70, 120, 240, 150);
  }
  return c.toBuffer("image/png");
}

test("a floating promo sticker is dropped and the bottle stays centred", async () => {
  const clean = await composeCleanStudio(source({}));
  const stuck = await composeCleanStudio(source({ sticker: true }));
  assert.ok(clean && stuck, "both sources should composite");

  const red = await stickerRedPx(stuck!);
  assert.ok(red < 200, `the red promo sticker must not survive (${red} red px outside the badge)`);

  const cx = await inkCentreX(stuck!);
  assert.ok(
    Math.abs(cx - 0.5) < 0.08,
    `bottle should sit near the middle, got centre-of-ink at ${(cx * 100).toFixed(1)}%`,
  );

  // and it should land where it lands with no sticker at all
  const base = await inkCentreX(clean!);
  assert.ok(
    Math.abs(cx - base) < 0.05,
    `sticker changed the layout: ${(base * 100).toFixed(1)}% → ${(cx * 100).toFixed(1)}%`,
  );
});

test("a gift tube sharing the floor is KEPT", async () => {
  const withTube = await composeCleanStudio(source({ tube: true }));
  assert.ok(withTube, "should composite");
  const img = await loadImage(withTube!);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  // the tube's brown must still be present
  let brown = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - 0x5a) < 26 && Math.abs(d[i + 1] - 0x46) < 26 && Math.abs(d[i + 2] - 0x32) < 26) brown++;
  }
  assert.ok(brown > 500, `gift tube was dropped (only ${brown} brown px survived)`);
});

test("a lone product is untouched by the filter", async () => {
  const out = await composeCleanStudio(source({}));
  assert.ok(out, "should composite");
  const img = await loadImage(out!);
  assert.equal(img.width, SIZE);
  assert.equal(img.height, SIZE);
});
