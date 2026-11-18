/**
 * Operator-uploaded brand logos („Качи лого на марката").
 *
 * Covers the pure parts with no Supabase and no AI: the brand-key slug, which
 * uploaded file a product picks up (and in what order), the upload guard, SVG
 * rasterising, and that a trusted upload is composed onto the Марка slide.
 *
 * Run: npx tsx --test scripts/_brand-logo-upload.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { brandLogoSlug, brandLogoKey, pickUploadedLogoFile } from "../src/lib/brand-logo-key";
import {
  validateBrandLogoUpload,
  sizeSvgForRaster,
  normalizeLogoToPng,
} from "../src/lib/brand-logo-upload";
import { composeBrandSlide, LogoRefusedError } from "../src/lib/brand-logo";

test("brand slug: stable ascii key", () => {
  assert.equal(brandLogoSlug("Johnnie Walker"), "johnnie-walker");
  assert.equal(brandLogoSlug("  JOHNNIE   walker "), "johnnie-walker");
  assert.equal(brandLogoSlug("Jack Daniel's"), "jack-daniels");
  assert.equal(brandLogoSlug("Jack Daniel’s"), "jack-daniels");
  assert.equal(brandLogoSlug("Moët & Chandon"), "moet-chandon");
  assert.equal(brandLogoSlug("Джони Уокър"), "dzhoni-uokar");
  assert.equal(brandLogoSlug(""), "");
  assert.equal(brandLogoSlug(null), "");
  assert.ok(brandLogoSlug("x".repeat(200)).length <= 60);
  assert.equal(brandLogoKey("johnnie-walker"), "brand-logos/johnnie-walker.png");
});

const FILES = ["johnnie-walker.png", "chivas-regal.png", "le-petit-balthazar.png", "jim.png", ".emptyFolderPlaceholder"];

test("pick: exact Claude brand first", () => {
  assert.equal(
    pickUploadedLogoFile(FILES, {
      brand: "Johnnie Walker",
      label: "Johnnie Walker",
      productName: "Уиски Johnnie Walker Black Label 0.7л 40%",
    }),
    "johnnie-walker.png",
  );
});

test("pick: same brand, different products, one file", () => {
  for (const productName of [
    "Уиски Johnnie Walker Red Label 1л",
    "Johnnie Walker Blue Label 700ml 40%",
    "Уиски Johnnie Walker Double Black 0.7л",
  ]) {
    // No brand extract (no key / model hiccup): the derived label is the long
    // listing, so it falls to the whole-word match inside the name.
    assert.equal(
      pickUploadedLogoFile(FILES, { brand: "", label: productName, productName }),
      "johnnie-walker.png",
      productName,
    );
  }
});

test("pick: code-derived label when there is no Claude brand", () => {
  assert.equal(
    pickUploadedLogoFile(FILES, {
      brand: "",
      label: "Le Petit Balthazar",
      productName: "Le Petit Balthazar - Viognier & Sauvignon blanc",
    }),
    "le-petit-balthazar.png",
  );
});

test("pick: no false hits", () => {
  // Other brand.
  assert.equal(
    pickUploadedLogoFile(FILES, { brand: "Glenfiddich", label: "Glenfiddich", productName: "Glenfiddich 12 0.7л" }),
    null,
  );
  // Partial word: "chivas" alone must not match "chivas-regal".
  assert.equal(pickUploadedLogoFile(FILES, { brand: "", label: "", productName: "Chivas 18" }), null);
  // Too-short slugs never match by containment ("jim" inside "Jim Beam").
  assert.equal(pickUploadedLogoFile(FILES, { brand: "Jim Beam", label: "Jim Beam", productName: "Jim Beam White" }), null);
  // But an exact brand match still works for a short slug.
  assert.equal(pickUploadedLogoFile(FILES, { brand: "Jim", label: "Jim", productName: "x" }), "jim.png");
  // Nothing uploaded yet.
  assert.equal(pickUploadedLogoFile([], { brand: "Johnnie Walker", label: "", productName: "" }), null);
});

test("pick: longest uploaded brand wins on containment", () => {
  const files = ["absolut.png", "absolut-elyx.png"];
  assert.equal(
    pickUploadedLogoFile(files, { brand: "", label: "", productName: "Водка Absolut Elyx 1л" }),
    "absolut-elyx.png",
  );
  assert.equal(
    pickUploadedLogoFile(files, { brand: "", label: "", productName: "Водка Absolut Citron 1л" }),
    "absolut.png",
  );
});

test("upload guard", () => {
  assert.equal(validateBrandLogoUpload({ mime: "image/png", size: 1000 }), null);
  assert.equal(validateBrandLogoUpload({ mime: "image/svg+xml", size: 1000 }), null);
  assert.equal(validateBrandLogoUpload({ mime: "image/jpeg", size: 1000 }), null);
  assert.equal(validateBrandLogoUpload({ mime: "image/webp", size: 1000 }), null);
  assert.ok(validateBrandLogoUpload({ mime: "application/pdf", size: 1000 }));
  assert.ok(validateBrandLogoUpload({ mime: "image/png", size: 0 }));
  assert.ok(validateBrandLogoUpload({ mime: "image/png", size: 6 * 1024 * 1024 }));
});

test("svg sizing: root gets pixel size from viewBox, inner widths untouched", () => {
  const out = sizeSvgForRaster(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60" viewBox="0 0 200 60"><path stroke-width="2" d="M0 0"/></svg>`,
    1600,
  );
  assert.match(out, /<svg[^>]*width="1600"[^>]*height="480"/);
  assert.match(out, /viewBox="0 0 200 60"/);
  assert.match(out, /stroke-width="2"/);
  // No viewBox: one is added from the old size so the drawing still scales.
  const noVb = sizeSvgForRaster(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"></svg>`, 1000);
  assert.match(noVb, /width="1000" height="500" viewBox="0 0 100 50"/);
});

const SVG_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><rect x="10" y="10" width="180" height="40" fill="#1c1b19"/></svg>`;

test("normalize: svg rasterises large and crisp", async () => {
  const png = await normalizeLogoToPng(Buffer.from(SVG_LOGO), "image/svg+xml");
  const img = await loadImage(png);
  assert.equal(img.width, 1600);
  assert.equal(img.height, 480);
});

test("normalize: unreadable file throws", async () => {
  await assert.rejects(() => normalizeLogoToPng(Buffer.from("not an image"), "image/png"));
});

function colouredBox(): Buffer {
  // A logo that genuinely lives in a red box (opaque, mostly non-white).
  const c = createCanvas(400, 200);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 400, 200);
  ctx.fillStyle = "#b3141c";
  ctx.fillRect(20, 20, 360, 160);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(80, 80, 240, 40);
  return c.toBuffer("image/png");
}

test("compose: scraped coloured box refused, trusted upload accepted", async () => {
  await assert.rejects(() => composeBrandSlide(colouredBox()), LogoRefusedError);
  const slide = await loadImage(await composeBrandSlide(colouredBox(), { trusted: true }));
  assert.equal(slide.width, 1024);
  const c = createCanvas(1024, 1024);
  const ctx = c.getContext("2d");
  ctx.drawImage(slide, 0, 0);
  // The box is scaled to ~798x362 and centred (y ≈ 331..693); y=400 is red,
  // the middle (y=512) is the white bar inside it.
  const centre = ctx.getImageData(512, 400, 1, 1).data;
  assert.ok(centre[0] > 150 && centre[1] < 60, `expected red, got ${[...centre]}`);
  const corner = ctx.getImageData(5, 5, 1, 1).data; // white plate
  assert.deepEqual([...corner].slice(0, 3), [255, 255, 255]);
});

test("compose: light ink on transparent refused even when trusted", async () => {
  const c = createCanvas(300, 100);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#f5f5f5";
  ctx.fillRect(20, 20, 260, 60);
  await assert.rejects(
    () => composeBrandSlide(c.toBuffer("image/png"), { trusted: true }),
    (e: unknown) => e instanceof LogoRefusedError && e.reason === "light-on-transparent",
  );
});
