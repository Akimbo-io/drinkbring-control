# Upload-your-own source photo → regenerate images — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the operator upload a bottle photo in the review panel; the clean shot and scene redraw from it (brand slide untouched), even if images were already generated.

**Architecture:** A thin new upload endpoint stores the file in Supabase Storage (`media` bucket) and returns a stable public URL. That URL becomes the row's `imageSource`; the existing per-slot regeneration (`generate-images` with `sourceRef`) redraws `clean` + `scene`. Default composites the photo to white house style; an "as-is" tickbox uses it exactly as sent for the hero.

**Tech Stack:** Next.js 16 (App Router, route handlers), React 19 client component, Supabase Storage (`@/lib/supabase/admin`), pnpm, TypeScript. No unit-test framework in this repo — verification is `pnpm lint`, `pnpm build` (the type gate), and small `tsx` scripts (the `scripts/_*.mts` pattern).

## Global Constraints

- **Branch:** work on `fix/real-brand-logos`. Never commit to `main`. Verify `git branch --show-current` before every commit.
- **Commit trailer:** every commit message ends with `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **Package manager:** pnpm only. Never `npm install` (it damages the tree; repair is `pnpm install --force`).
- **Next.js is non-standard here:** before writing route-handler code, skim `node_modules/next/dist/docs/` for the current route-handler + `Request`/`Response` conventions (per `AGENTS.md`).
- **BG UI copy:** all user-facing strings in Bulgarian, informal „ти". **No em dashes anywhere** (UI copy or commit text) — use commas or parentheses.
- **Tab-clobber safety:** persist row changes only through the existing `patchRow` / `patchSlots` helpers (they route through the debounced merge-writer that re-reads the fresh batch). Never write the batch state directly.
- **Brand slide is never redrawn** from a bottle photo.
- **Credits:** the paid scene render is already gated by `canAfford` inside `generate-images`. Do not add or remove credit logic; this feature spends ~1 credit (the scene) per redo.

---

### Task 1: Source-upload lib + endpoint

**Files:**
- Create: `src/lib/catalog-source-upload.ts`
- Create: `src/app/api/catalog/upload-source/route.ts`
- Test (verify script): `scripts/_verify-source-upload.mts`

**Interfaces:**
- Produces (consumed by Task 2 via HTTP):
  - `POST /api/catalog/upload-source` — multipart body `{ file: File, name: string, sku?: string, productId?: string }` → `200 { ok: true, url: string }` or `4xx/5xx { error: string }`.
- Produces (lib exports, consumed by the route):
  - `validateSourceUpload(input: { mime: string; size: number }): { error: string } | null`
  - `sourceKeyBase(product: { name: string; sku?: string | null }, productId?: number | null): string`
  - `storeSourceImage(input: { buf: Buffer; mime: string; keyBase: string }): Promise<{ url: string } | { error: string }>`

- [ ] **Step 1: Write the failing verify script (pure validation)**

Create `scripts/_verify-source-upload.mts`:

```ts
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
```

- [ ] **Step 2: Run it to confirm it fails (module not found)**

Run: `npx tsx scripts/_verify-source-upload.mts`
Expected: FAIL — cannot resolve `../src/lib/catalog-source-upload`.

- [ ] **Step 3: Implement the lib**

Create `src/lib/catalog-source-upload.ts`:

```ts
/**
 * Receiving an operator-supplied source photo for a catalog product: validate it,
 * store it durably in Supabase Storage, and hand back a stable public URL. That
 * URL feeds the normal image pipeline as the product's `sourceRef` (it lives in
 * our public bucket, so resolveKieRef uses it as-is).
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

// Same bucket the generated slides live in (private const in social-image.ts).
const MEDIA_BUCKET = "media";
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 10 * 1024 * 1024;

/** Pure guard: returns an error object to reject, or null to accept. */
export function validateSourceUpload(input: { mime: string; size: number }): { error: string } | null {
  if (!ALLOWED.has(input.mime)) return { error: "Файлът трябва да е снимка (JPEG, PNG или WebP)." };
  if (input.size <= 0) return { error: "Файлът е празен." };
  if (input.size > MAX_BYTES) return { error: "Снимката е твърде голяма (макс. 10 MB)." };
  return null;
}

function extFor(mime: string): string {
  return mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
}

/** Short ascii slug for a fully-Cyrillic name, so the object key is stable. */
function slug(name: string): string {
  const s = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return s || "product";
}

/** Stable per-product source key base: `catalog/<idPart>-source`. Keyed off the
 *  CloudCart id when known, else the SKU, else a name slug, so a re-upload for the
 *  same product overwrites the same object. */
export function sourceKeyBase(product: { name: string; sku?: string | null }, productId?: number | null): string {
  const idPart = productId ?? product.sku ?? slug(product.name);
  return `catalog/${idPart}-source`;
}

/** Upload the buffer (upsert) and return a cache-busted public URL. */
export async function storeSourceImage(input: {
  buf: Buffer; mime: string; keyBase: string;
}): Promise<{ url: string } | { error: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { error: "Няма налично хранилище за снимки." };
  const key = `${input.keyBase}.${extFor(input.mime)}`;
  const { error } = await sb.storage
    .from(MEDIA_BUCKET)
    .upload(key, input.buf, { contentType: input.mime, upsert: true });
  if (error) return { error: error.message };
  const base = sb.storage.from(MEDIA_BUCKET).getPublicUrl(key).data.publicUrl;
  // ?v= so the operator sees the fresh upload immediately (mirrors rehostImage).
  return { url: `${base}?v=${Date.now()}` };
}
```

- [ ] **Step 4: Run the verify script to confirm it passes**

Run: `npx tsx scripts/_verify-source-upload.mts`
Expected: `ALL PASS` (6 pure checks + 3 live-storage checks). If the live-storage checks fail with an auth error, confirm `.env` has the Supabase service-role key the other `scripts/_*.mts` use.

- [ ] **Step 5: Create the route handler**

First skim `node_modules/next/dist/docs/` for the current route-handler signature, then create `src/app/api/catalog/upload-source/route.ts`:

```ts
/**
 * POST /api/catalog/upload-source
 *
 * Receive an operator-supplied source photo (multipart `file`), store it durably,
 * and return its public URL. The caller sets that URL as the product's source and
 * regenerates the clean + scene slides from it. Touches no AI and no CloudCart.
 *
 * Body (multipart): file, name, sku?, productId?
 * Returns: { ok: true, url } | { error }
 */
import { getAuthUser, unauthorized } from "@/lib/auth";
import { validateSourceUpload, storeSourceImage, sourceKeyBase } from "@/lib/catalog-source-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ error: "Невалидни данни във формата." }, 400);
  }

  const file = fd.get("file");
  if (!(file instanceof File)) return json({ error: "Липсва файл (поле 'file')." }, 400);

  const bad = validateSourceUpload({ mime: file.type, size: file.size });
  if (bad) return json(bad, 400);

  const name = String(fd.get("name") ?? "").trim() || "product";
  const sku = ((fd.get("sku") as string) || "").trim() || null;
  const productIdRaw = (fd.get("productId") as string) || "";
  const productId = /^\d+$/.test(productIdRaw) ? Number(productIdRaw) : null;

  const buf = Buffer.from(await file.arrayBuffer());
  const keyBase = sourceKeyBase({ name, sku }, productId);
  const stored = await storeSourceImage({ buf, mime: file.type, keyBase });
  if ("error" in stored) return json(stored, 502);

  return json({ ok: true, url: stored.url });
}
```

- [ ] **Step 6: Type-check + lint the new backend**

Run: `pnpm build` then `pnpm lint`
Expected: build compiles (route + lib type-check clean); lint reports no new errors in the two new files.

- [ ] **Step 7: Commit**

```bash
git branch --show-current   # must print fix/real-brand-logos
git add src/lib/catalog-source-upload.ts src/app/api/catalog/upload-source/route.ts scripts/_verify-source-upload.mts
git commit -m "feat(catalog): endpoint to store an operator-uploaded source photo

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Review-panel upload button + wiring

**Files:**
- Modify: `src/components/catalog/review-sheet.tsx` (parent `uploadSource` handler; `ImagePanel` props, state, and render ~lines 2413-2560)

**Interfaces:**
- Consumes (from Task 1): `POST /api/catalog/upload-source` → `{ ok, url }`.
- Consumes (existing, unchanged): `onGenerateSlide(slide, manualSource?)` (per-slot regen, already wired to `/api/catalog/generate-images`); `patchRow` / `patchSlots` (persistence); `row.imageSource` (already on `ReviewRow`).
- Produces: a new `ImagePanel` prop `onUploadSource: (file: File) => Promise<string>` (returns the stored URL after persisting `imageSource`).

- [ ] **Step 1: Add the parent `uploadSource` handler**

In `review-sheet.tsx`, alongside `startSlide` (near line 496), add:

```tsx
/* --- upload the operator's own source photo, persist it as the row's source --- */
const uploadSource = React.useCallback(
  async (id: string, file: File): Promise<string> => {
    const row = getRow(id);
    if (!row) throw new Error("Няма такъв ред.");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("name", row.name);
    if (row.sku) fd.append("sku", row.sku);
    if (row.productId != null) fd.append("productId", String(row.productId));
    const res = await fetch("/api/catalog/upload-source", { method: "POST", body: fd });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
    if (!res.ok || !data.ok || !data.url) throw new Error(data.error || `HTTP ${res.status}`);
    patchRow(id, { imageSource: data.url });
    return data.url;
  },
  [getRow, patchRow],
);
```

- [ ] **Step 2: Pass the handler to `ImagePanel`**

Find where `<ImagePanel ... />` is rendered (it already receives `onGenerate`, `onGenerateSlide`, `onPatch`). Add:

```tsx
onUploadSource={(file) => uploadSource(row.id, file)}
```

- [ ] **Step 3: Extend the `ImagePanel` prop type + state**

In the `ImagePanel({ ... })` signature (line 2413), add `onUploadSource` to the props type:

```tsx
onUploadSource: (file: File) => Promise<string>;
```

Inside the component (near the other `useState` at line 2431), add:

```tsx
// The operator's own photo: use it exactly as sent (skip the white-studio
// composite) when ticked; otherwise it goes through the house style.
const [asIs, setAsIs] = React.useState(false);
const [uploading, setUploading] = React.useState(false);
const fileInputRef = React.useRef<HTMLInputElement>(null);

// Upload → set as the row's source → redraw the two slides that depend on the
// bottle photo. Brand is never touched. Reuses onGenerateSlide so each tile shows
// the existing per-slot spinner (busySlot) as it lands.
const onPickFile = async (file: File | undefined) => {
  if (!file || uploading || busySlot || generating) return;
  setUploading(true);
  try {
    const url = await onUploadSource(file); // POSTs + persists imageSource
    if (asIs) {
      onPatch({ imageSlots: { ...(row.imageSlots ?? {}), clean: url } }); // hero = the photo
      setBusySlot("scene");
      try { await onGenerateSlide("scene", url); } finally { setBusySlot(null); }
    } else {
      for (const slide of ["clean", "scene"] as SlotKey[]) {
        setBusySlot(slide);
        try { await onGenerateSlide(slide, url); } finally { setBusySlot(null); }
      }
    }
  } catch {
    // onUploadSource / onGenerateSlide surface the error on the row (imageError).
  } finally {
    setUploading(false);
  }
};
```

- [ ] **Step 4: Render the upload control**

Under the image grid (after the `</div>` that closes the `grid grid-cols-2` block near line 2542, before the flag-note editor), add:

```tsx
{/* Качи своя снимка → прегенерира студийната снимка и сцената от нея. */}
<div className="mt-3 space-y-2 rounded-lg border border-dashed border-line-strong bg-surface-2/20 p-2.5">
  <input
    ref={fileInputRef}
    type="file"
    accept="image/jpeg,image/png,image/webp"
    className="hidden"
    onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ""; }}
  />
  <button
    type="button"
    disabled={uploading || busySlot != null || generating}
    onClick={() => fileInputRef.current?.click()}
    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-2/60 px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass disabled:opacity-50"
  >
    {uploading ? <Icons.loader className="size-3.5 animate-spin" /> : <Icons.upload className="size-3.5" />}
    Качи своя снимка
  </button>
  <label className="flex cursor-pointer items-center gap-2 text-[10.5px] text-cream-faint">
    <input type="checkbox" checked={asIs} onChange={(e) => setAsIs(e.target.checked)} className="size-3.5 accent-brass" />
    Използвай точно както е качена (без студийна обработка)
  </label>
</div>
```

If `Icons.upload` does not exist, use an existing icon already imported in this file (e.g. `Icons.image` or `Icons.sparkles`) — do not add a new icon dependency.

- [ ] **Step 5: Type-check + lint**

Run: `pnpm build` then `pnpm lint`
Expected: compiles clean; no new lint errors. Fix any type mismatch on the new prop or `SlotKey` usage before proceeding.

- [ ] **Step 6: Manual dev smoke (real, end-to-end)**

```bash
pnpm dev
```
Open a saved review batch at `/catalog/queue` (or `/catalog/review`), pick a product, and in the Снимки panel:
1. Click **„Качи своя снимка"**, choose a bottle photo. Expected: the studio tile then the scene tile each spin and refresh; the brand tile does not move; the pasted-URL field is untouched.
2. Reload the page. Expected: the product keeps the uploaded-derived images (the source persisted as `imageSource`).
3. Tick **„Използвай точно както е качена"**, upload again. Expected: the studio tile becomes exactly the uploaded photo (no white-studio compositing); only the scene re-renders.

Note for the reviewer: the scene render spends ~1 credit and needs a funded balance; in the cloud the auto image-search is blocked, which is exactly why an uploaded source is useful.

- [ ] **Step 7: Commit**

```bash
git branch --show-current   # must print fix/real-brand-logos
git add src/components/catalog/review-sheet.tsx
git commit -m "feat(catalog): upload your own source photo in the review panel

Качи своя снимка sets the row's source and redraws studio + scene from it
(brand untouched); 'use as-is' tickbox skips the white-studio composite.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage:**
- One-button „Качи своя снимка" per product → Task 2 Step 4. ✅
- Clean + scene redraw, brand untouched → Task 2 Step 3 (`onPickFile` loops only `["clean","scene"]` / `["scene"]`). ✅
- House-style default vs „use exactly as uploaded" tickbox → Task 2 Steps 3-4 (`asIs`). ✅
- Persist uploaded photo as the source (`imageSource`) → Task 1 (URL) + Task 2 Step 1 (`patchRow imageSource`). ✅
- Storage endpoint, validation, stable key → Task 1. ✅
- Tab-clobber safety → uses `patchRow`/`patchSlots` only (Global Constraints + Task 2). ✅
- Cost ~1 credit, existing gate unchanged → no credit code touched. ✅
- Error handling (bad file, one slide fails) → Task 1 validation + Task 2 `onPickFile` try/catch reusing existing per-slide error surfacing. ✅
- Out of scope (brand redraw, already-live re-push, server-side as-is clean) → not implemented, matches spec. ✅

**Placeholder scan:** no TBD/TODO; every code step has full code. The only conditional is Task 2 Step 4's icon fallback, which names concrete existing alternatives. ✅

**Type consistency:** `validateSourceUpload → {error}|null`, `storeSourceImage → {url}|{error}`, `sourceKeyBase → string`, route → `{ok,url}`, `onUploadSource: (file) => Promise<string>` returning the persisted URL, consumed by `onPickFile`. Names match across tasks. ✅
