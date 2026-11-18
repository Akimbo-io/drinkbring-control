/**
 * regionBusyness must score a cluttered corner higher than a calm one — that's
 * the whole basis for moving the scene badge off the glass.
 *
 *   npx tsx scripts/_badge-corner.test.mts
 */
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { regionBusyness } from "../src/lib/badge";

const W = 400;
const H = 400;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");

// Flat calm background everywhere.
ctx.fillStyle = "#3a3a3a";
ctx.fillRect(0, 0, W, H);

// A calm region reads ~0 variance.
const calm = regionBusyness(ctx, 20, H - 120, 100, W, H);
assert.ok(calm < 5, `flat fill should be near-zero variance, got ${calm}`);

// Paint high-contrast clutter into the bottom-RIGHT (a "glass with highlights").
for (let i = 0; i < 2000; i++) {
  const gx = W - 120 + Math.floor((i * 37) % 100);
  const gy = H - 120 + Math.floor((i * 53) % 100);
  ctx.fillStyle = i % 2 ? "#ffffff" : "#000000";
  ctx.fillRect(gx, gy, 2, 2);
}

const brBusy = regionBusyness(ctx, W - 120, H - 120, 100, W, H);
const blBusy = regionBusyness(ctx, 20, H - 120, 100, W, H);
assert.ok(brBusy > blBusy * 5, `busy corner should dominate: br=${brBusy} bl=${blBusy}`);

// The drawBadge decision rule: bottom-left wins only when clearly calmer.
assert.ok(blBusy < brBusy * 0.7, "calmer corner should trip the move threshold");

// Out-of-bounds region must clamp, not throw.
assert.doesNotThrow(() => regionBusyness(ctx, W - 10, H - 10, 100, W, H));

console.log("✅ badge-corner: all assertions passed");
