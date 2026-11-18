/**
 * detectBaseLine: where a bottle really ends when the source photo carries a
 * baked-in reflection or shadow puddle, and when it must NOT be trimmed.
 *
 *  1. plain bottle on white -> base = bottom of the bottle (scan)
 *  2. bottle + faded mirrored copy under it -> base = bottom of the bottle,
 *     the reflection is cut (reflection axis)
 *  3. frosted bottle (pale lower third, no reflection) -> nothing is trimmed
 *  4. bottle + short faint shadow puddle -> puddle is dropped (scan / tail)
 *  5. composeStudioNoKey stands the bottle on the contact line for 1 and 2
 *     alike, and draws a contact shadow that touches the base.
 *
 * Run: npx tsx --test scripts/_studio-base.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage, type SKRSContext2D } from "@napi-rs/canvas";

const W = 400, H = 900, X0 = 150, BW = 100, TOP = 100, BOT = 640; // bottle body 100..640

/** A "bottle" with label-like horizontal bars so rows differ from their
 *  neighbours (a real reflection mirrors text and edges, not a flat block). */
function drawBottle(ctx: SKRSContext2D, pale = false) {
  ctx.fillStyle = pale ? "#f2f2f2" : "#20402a";
  ctx.fillRect(X0, TOP, BW, BOT - TOP);
  ctx.fillStyle = pale ? "#20402a" : "#e8e0c0";
  const bars = [120, 131, 150, 162, 175, 200, 214, 240, 262, 300, 320, 345, 380, 402, 430, 455, 480, 520, 550, 590, 615];
  bars.forEach((y, i) => ctx.fillRect(X0 + 10 + (i % 5) * 6, y, BW - 20 - (i % 4) * 14, 4 + (i % 3)));
}
function source(kind: "plain" | "reflection" | "frosted" | "puddle"): Buffer {
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  if (kind === "frosted") {
    drawBottle(ctx);
    ctx.fillStyle = "#f4f4f4"; ctx.fillRect(X0, 460, BW, BOT - 460); // pale lower third, still glass
    return c.toBuffer("image/png");
  }
  drawBottle(ctx);
  if (kind === "reflection") {
    // faded mirrored copy, 25% of the bottle, as shop photos have it
    const bottle = createCanvas(W, H); const b = bottle.getContext("2d"); drawBottle(b);
    ctx.save(); ctx.globalAlpha = 0.35; ctx.translate(0, BOT * 2 + 1); ctx.scale(1, -1);
    ctx.drawImage(bottle, 0, BOT - 140, W, 140, 0, BOT - 140, W, 140);
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.fillRect(0, BOT + 60, W, 100); // fade-out
  }
  if (kind === "puddle") {
    ctx.fillStyle = "rgba(0,0,0,0.06)";
    ctx.beginPath(); ctx.ellipse(X0 + BW / 2, BOT + 8, BW * 0.7, 12, 0, 0, Math.PI * 2); ctx.fill();
  }
  return c.toBuffer("image/png");
}
async function pixels(png: Buffer) {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height); const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0);
  return { d: ctx.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height };
}
async function detect(png: Buffer) {
  const { detectBaseLine } = await import("../src/lib/studio-base");
  const { d, w, h } = await pixels(png);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; if (d[i + 3] < 24) continue;
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const ch = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    if (lum >= 248 && ch <= 12) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return detectBaseLine(d, w, { minX, maxX, minY, maxY });
}

test("plain bottle: base is the bottom of the bottle", async () => {
  const r = await detect(source("plain"));
  assert.ok(Math.abs(r.baseY - (BOT - 1)) <= 1, `baseY ${r.baseY} vs ${BOT - 1}`);
});

test("baked reflection is cut at the real base", async () => {
  const r = await detect(source("reflection"));
  assert.equal(r.method, "reflection");
  assert.ok(Math.abs(r.baseY - (BOT - 1)) <= 3, `baseY ${r.baseY} vs ${BOT - 1}`);
});

test("frosted lower body is glass, not shadow: nothing trimmed", async () => {
  const r = await detect(source("frosted"));
  assert.ok(Math.abs(r.baseY - (BOT - 1)) <= 1, `baseY ${r.baseY} vs ${BOT - 1}`);
});

test("faint shadow puddle under the bottle is dropped", async () => {
  const r = await detect(source("puddle"));
  assert.ok(Math.abs(r.baseY - (BOT - 1)) <= 2, `baseY ${r.baseY} vs ${BOT - 1}`);
});

test("composeStudioNoKey: bottle stands on the contact line, shadow touches it", async () => {
  const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
  const SIZE = 1254, BASE = Number(process.env.CATALOG_STUDIO_BASE ?? "0.80");
  const contact = Math.round(SIZE * BASE);
  for (const kind of ["plain", "reflection"] as const) {
    const out = await composeStudioNoKey(source(kind));
    assert.ok(out, `${kind}: composer bailed`);
    const { d, w } = await pixels(out);
    const x = Math.floor(w / 2);
    // last row of the upright bottle at the centre column: strong ink above the contact line
    let lastInk = -1;
    for (let y = 0; y < contact; y++) { const i = (y * w + x) * 4; if (255 - Math.min(d[i], d[i + 1], d[i + 2]) > 60) lastInk = y; }
    assert.ok(Math.abs(lastInk - (contact - 1)) <= 2, `${kind}: bottle bottom at ${lastInk}, contact ${contact}`);
    // the contact shadow: a pixel just outside the bottle, on the contact line, is not pure white
    let left = w;
    for (let xx = 0; xx < w; xx++) { const i = ((contact - 3) * w + xx) * 4; if (255 - Math.min(d[i], d[i + 1], d[i + 2]) > 60) { left = xx; break; } }
    let lum = 0;
    for (let xx = left - 30; xx < left; xx++) { const i = ((contact - 1) * w + xx) * 4; lum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
    lum /= 30;
    assert.ok(lum < 254, `${kind}: no shadow beside the base (mean lum ${lum.toFixed(2)})`);
  }
});
