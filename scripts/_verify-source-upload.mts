/**
 * Verify the source-upload lib: pure validation rules (no network) + a live
 * Storage round-trip (uploads a 1x1 PNG, fetches it back). Run:
 *   npx tsx scripts/_verify-source-upload.mts
 */
import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
process.env.SUPABASE_URL ??= process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const { validateSourceUpload, sourceKeyBase, storeSourceImage } = await import("../src/lib/catalog-source-upload");

let fail = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "✅" : "❌"} ${msg}`); if (!cond) fail++; };

// pure validation
ok(validateSourceUpload({ mime: "text/plain", size: 100 }) !== null, "rejects non-image mime");
ok(validateSourceUpload({ mime: "image/png", size: 0 }) !== null, "rejects empty file");
ok(validateSourceUpload({ mime: "image/png", size: 11 * 1024 * 1024 }) !== null, "rejects >10MB");
ok(validateSourceUpload({ mime: "image/png", size: 5000 }) === null, "accepts a small png");
ok(sourceKeyBase({ name: "Тест", sku: "999" }, null).endsWith("-source"), "key ends with -source");
ok(sourceKeyBase({ name: "X" }, 42) === "catalog/42-source", "key uses productId when present");

// live storage round-trip (real network)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
const stored = await storeSourceImage({ buf: PNG, mime: "image/png", keyBase: "catalog/_verify-source" });
ok(!("error" in stored), "storeSourceImage returned a url, not an error");
if (!("error" in stored)) {
  const r = await fetch(stored.url);
  ok(r.ok, `uploaded url fetchable (${r.status})`);
  ok((r.headers.get("content-type") ?? "").startsWith("image/"), "stored object is an image");
}
console.log(fail ? `\n${fail} FAILED` : "\nALL PASS");
process.exit(fail ? 1 : 0);
