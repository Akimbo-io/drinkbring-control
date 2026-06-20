# Theme-Driven Blog Images Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make blog images reflect each article's actual theme/mood (cover = atmospheric scene + title; body = themed image with the real bottles) instead of a generic category still-life.

**Architecture:** Claude writes two scene briefs per article (`thumbnail_scene`, `body_scene`) inside the stored `doc` jsonb; the on-demand image route reads them, generating a mood cover (no product refs, title composited) and a themed body image (scene + real catalog-photo refs). Old posts get scenes backfilled lazily by a cheap Claude call. Pure prompt-construction logic is extracted into a new, unit-tested module.

**Tech Stack:** Next.js 16, TypeScript, OpenAI `gpt-image-2`, Anthropic (Claude Sonnet) streaming, Supabase. Spec: `docs/superpowers/specs/2026-06-20-blog-theme-driven-images-design.md`.

---

## ⚠️ Concurrency note (read before starting)

A parallel process is committing to `audit-fixes` and **actively editing `src/lib/blog-generate.ts`** (it recently added an `isMiniature` filter). Before each task: re-read the target function in its CURRENT state and apply the change against that, not against line numbers in this plan. All "Modify" anchors below reference **function names / quoted code**, not line numbers, for this reason. Consider running in a git worktree to isolate.

## File map

| File | Responsibility | Action |
|------|----------------|--------|
| `src/lib/blog-standard.ts` | Claude prompt contract | Modify (add scene fields + rule) |
| `src/lib/blog-generate.ts` | Generation pipeline, `BlogDoc` type | Modify (type fields + backfill helper) |
| `src/lib/blog-image-prompts.ts` | **NEW** pure prompt construction (scenes, fallback, people clause) | Create |
| `src/lib/social-image.ts` | Image API calls (gpt-image-2), catalog refs | Modify (remove prompt builders, keep generators) |
| `src/app/api/blog/[id]/image/route.ts` | Orchestrates cover + body generation | Modify (read scenes, split refs, lazy backfill) |
| `tests/blog-standard.test.ts` | **NEW** contract test | Create |
| `tests/blog-image-prompts.test.ts` | **NEW** prompt-logic tests | Create |
| `docs/blog/image-generation-showcase.html` | **NEW** before/after showcase | Create |

## Verification strategy (adapted to this repo — no test runner exists)

- `npx tsc --noEmit` — primary gate every task (catches type/signature drift). Note: a pre-existing stale `.next` error about `api/blog-preview/route.js` is unrelated; ignore it. Filter with `npx tsc --noEmit 2>&1 | grep -v "blog-preview"`.
- `npm run lint` — every task.
- `npx tsx --test tests/<file>.test.ts` — for the two pure modules only (Tasks 1, 3). `tsx` is added as a devDep in Task 1; the tested modules have **no `@/` imports** so the loader resolves them cleanly.
- Real image generation is **manual / user-triggered** (paid gpt-image-2 — standing guardrail; the agent never fires it).

---

### Task 1: Add scene fields to the Claude contract + set up the test runner

**Files:**
- Modify: `src/lib/blog-standard.ts` (`buildSystemPrompt`, `buildUserBrief`)
- Create: `tests/blog-standard.test.ts`
- Modify: `package.json` (add `tsx` devDep + `test` script)

- [ ] **Step 1: Add `tsx`, a test script, and exclude `tests/` from tsc**

Run:
```bash
cd "C:/Users/babas/OneDrive/Documents/Coding/Alcohol"
npm install -D tsx
```
Add to the `scripts` block in `package.json` (explicit files — globs don't expand reliably here; both files exist by the end of Task 3):
```json
    "test": "tsx --test tests/blog-standard.test.ts tests/blog-image-prompts.test.ts"
```
If `tsx --test` errors on this tsx version, the fallback command is `node --import tsx --test <files>`.

Then add `"tests"` to the `exclude` array in `tsconfig.json` so neither `tsc`
nor `next build` type-checks the test files (they run only under tsx). For
example, if it reads `"exclude": ["node_modules"]`, make it
`"exclude": ["node_modules", "tests"]`.

- [ ] **Step 2: Write the failing contract test**

Create `tests/blog-standard.test.ts`:
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "../src/lib/blog-standard";

test("system prompt advertises both scene fields in the JSON contract", () => {
  const p = buildSystemPrompt("recipe");
  assert.match(p, /"thumbnail_scene"/);
  assert.match(p, /"body_scene"/);
});

test("system prompt tells the model to write scenes in English with no on-image text", () => {
  const p = buildSystemPrompt("guide");
  assert.match(p, /English|английски/i);
});
```

- [ ] **Step 3: Run the test, verify it fails**

Run: `npx tsx --test tests/blog-standard.test.ts`
Expected: FAIL — assertions on `thumbnail_scene` / `body_scene` not found.

- [ ] **Step 4: Add the two fields to the JSON example in `buildSystemPrompt`**

In `src/lib/blog-standard.ts`, find this exact line inside the JSON example:
```
  "category": "...", "tags": ["..."],
```
Replace it with:
```
  "category": "...", "tags": ["..."],
  "thumbnail_scene": "English photo brief for the cover image",
  "body_scene": "English photo brief for one in-article image",
```

- [ ] **Step 5: Add the explaining rule to ТВЪРДИ ПРАВИЛА**

In `buildSystemPrompt`, find the rule line that ends with `meta_description 120–160 знака.` and insert a new bullet immediately after it:
```
- "thumbnail_scene" и "body_scene": кратки ФОТО-сцени за генератора на изображения, написани на АНГЛИЙСКИ (моделът за изображения работи по-добре на английски). thumbnail_scene = атмосферна корица, която улавя настроението/повода/мястото на темата (може да включва хора — барман, гости — когато пасват на сцената); опиши място, светлина, време на деня, реквизит; остави долната лява част на кадъра спокойна за заглавие. body_scene = сцена, която показва избраните напитки в контекст. И в двете: без текст/букви/надписи в кадъра, без измислени марки или етикети, без лога — реалните бутилки се добавят от кода.
```

- [ ] **Step 6: Remind the model to ground scenes in season (buildUserBrief)**

In `buildUserBrief`, find:
```
За всеки избран продукт върни: id (от списъка), best_for (кратко „Най-добър за…“), и intro_html —
абзац, който естествено го въвежда в текста. Не въвеждай продукт извън списъка.`;
```
Insert this line directly before that closing block (after the products list section), i.e. replace the above with:
```
За всеки избран продукт върни: id (от списъка), best_for (кратко „Най-добър за…“), и intro_html —
абзац, който естествено го въвежда в текста. Не въвеждай продукт извън списъка.

Сцените (thumbnail_scene, body_scene) трябва да отразяват сезона и повода по-горе (${season.label}) — конкретно място и настроение, не общ продуктов кадър.`;
```

- [ ] **Step 7: Run the test, verify it passes**

Run: `npx tsx --test tests/blog-standard.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 8: Typecheck + lint**

Run: `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → Expected: no output (clean).
Run: `npm run lint` → Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/lib/blog-standard.ts tests/blog-standard.test.ts package.json package-lock.json
git commit -m "feat(blog): Claude emits thumbnail_scene + body_scene briefs

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Carry the scene fields through `BlogDoc`

**Files:**
- Modify: `src/lib/blog-generate.ts` (`BlogDoc` type)

- [ ] **Step 1: Add the optional fields to the type**

In `src/lib/blog-generate.ts`, find the `BlogDoc` type and the line:
```
  closing_html?: string;
};
```
Replace with:
```
  closing_html?: string;
  /** English photographic scene briefs Claude writes for the image step. */
  thumbnail_scene?: string;
  body_scene?: string;
};
```

(No other change: `generateBlogPost` already persists the whole `doc`, so the
fields are stored automatically. `renderArticle` ignores them.)

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → Expected: no output.
Run: `npm run lint` → Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/blog-generate.ts
git commit -m "feat(blog): add scene fields to BlogDoc type

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Extract theme-driven prompt construction into a pure module

**Files:**
- Create: `src/lib/blog-image-prompts.ts`
- Modify: `src/lib/social-image.ts` (remove the prompt builders it currently exports)
- Modify: `src/app/api/blog/[id]/image/route.ts` (import builders from the new module)
- Create: `tests/blog-image-prompts.test.ts`

- [ ] **Step 1: Write the failing prompt-logic tests**

Create `tests/blog-image-prompts.test.ts`:
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBlogHeroPrompt,
  buildBlogThumbnailPrompt,
} from "../src/lib/blog-image-prompts";

test("body prompt embeds the provided scene and forbids text", () => {
  const p = buildBlogHeroPrompt("X", "Коктейли", {
    scene: "rooftop pool bar at golden hour",
    hasRefs: false,
  });
  assert.match(p, /rooftop pool bar at golden hour/);
  assert.match(p, /no text/i);
});

test("body prompt with refs asks to feature the real bottles", () => {
  const p = buildBlogHeroPrompt("X", "Уиски", { scene: "a cozy bar", hasRefs: true });
  assert.match(p, /reference|exact bottles/i);
});

test("body prompt falls back to a cocktails scene when none supplied", () => {
  const p = buildBlogHeroPrompt("X", "Коктейли", {});
  assert.match(p, /cocktail/i);
});

test("cover prompt leaves the lower-left calm and allows people", () => {
  const p = buildBlogThumbnailPrompt("X", "Коктейли", { scene: "poolside party" });
  assert.match(p, /lower-left/i);
  assert.doesNotMatch(p, /no people/i);
  assert.match(p, /poolside party/);
});
```

- [ ] **Step 2: Run the tests, verify they fail**

Run: `npx tsx --test tests/blog-image-prompts.test.ts`
Expected: FAIL — module `blog-image-prompts.ts` does not exist.

- [ ] **Step 3: Create the pure module**

Create `src/lib/blog-image-prompts.ts`:
```ts
/**
 * Pure prompt construction for blog images. No DB / network imports — kept
 * separate from social-image.ts (which makes the API calls) so the prompt
 * logic is unit-testable in isolation.
 *
 * Design (docs/superpowers/specs/2026-06-20-blog-theme-driven-images-design.md):
 *   - cover  → atmospheric MOOD scene + room for a composited title (no bottles)
 *   - body   → themed scene that can feature the REAL bottles (via refs)
 *   - scenes come from Claude (doc.thumbnail_scene / doc.body_scene); when absent
 *     we fall back to a per-cluster scene so old posts still look themed.
 */

/** Fallback scenes keyed by the 5 blog clusters (lowercased). Used only when
 *  Claude did not supply a scene. Lifestyle-leaning, not bare product shots. */
const CLUSTER_SCENE: Record<string, string> = {
  "уиски":
    "a warm whisky-tasting setting — amber drams in crystal glasses, a decanter and soft low light on a wooden bar",
  "вино и пенливо":
    "an inviting wine moment — open bottles and filled glasses on a sunlit table with grapes and linen",
  "коктейли":
    "a lively cocktail-bar scene — two vibrant cocktails with fresh citrus, mint and ice, a bartender's shaker and tools nearby",
  "подаръци и поводи":
    "a festive gifting scene — a premium bottle in an elegant gift box with a satin ribbon, warm celebratory light",
  "шоколад и съчетания":
    "an indulgent pairing scene — fine chocolate squares beside a glass of wine on a dark elegant surface",
};

const DEFAULT_SCENE =
  "an inviting, styled bar setting with premium bottles and glassware in warm, bright natural light";

function fallbackScene(cluster: string | null): string {
  return CLUSTER_SCENE[(cluster ?? "").toLowerCase().trim()] ?? DEFAULT_SCENE;
}

// People are allowed (user decision) but steered toward candid, well-formed output.
const PEOPLE_CLAUSE =
  "People are welcome when they suit the scene (a bartender mid-pour, guests enjoying the moment); " +
  "render them candidly and naturally, with well-formed hands and faces, never posed or staring at the camera. ";

const NO_TEXT_CLAUSE =
  "Absolutely no text, letters, words, captions, watermarks or logos anywhere in the image.";

// Keep the lower-left clear so lib/blog-cover can composite the title there.
const CLEAN_PLATE =
  "Keep the lower-left third of the frame calm and uncluttered (simpler background, gentle shadow) " +
  "so a title caption can be overlaid there later. ";

export type BlogPromptOpts = { scene?: string | null; hasRefs?: boolean };

/** In-article BODY image. Themed scene; with refs, the real bottles are heroes. */
export function buildBlogHeroPrompt(
  title: string,
  cluster: string | null,
  opts: BlogPromptOpts = {},
): string {
  const scene = opts.scene?.trim() || fallbackScene(cluster);
  const bottles = opts.hasRefs
    ? "Feature the exact bottles shown in the reference product images as the heroes of the scene — " +
      "render their labels, shapes and colours faithfully. "
    : "";
  return (
    `Premium editorial photograph for a drinks-magazine article: "${title}". ` +
    `Scene: ${scene}. ` +
    bottles +
    PEOPLE_CLAUSE +
    "Lighting: bright, soft, natural; airy editorial exposure, not dark or moody. " +
    "Camera: 85mm-equivalent, f/2.8, shallow depth of field. " +
    "Style: premium lifestyle photography, Harrods food-and-drink catalogue quality. " +
    NO_TEXT_CLAUSE
  );
}

/** Listing/social COVER. Pure mood scene (no product refs); title composited later. */
export function buildBlogThumbnailPrompt(
  title: string,
  cluster: string | null,
  opts: BlogPromptOpts = {},
): string {
  const scene = opts.scene?.trim() || fallbackScene(cluster);
  return (
    `Eye-catching cover photograph for a premium drinks-magazine article: "${title}". ` +
    `Scene: ${scene}. ` +
    PEOPLE_CLAUSE +
    "Lighting: warm, inviting, magazine-cover quality; rich but bright. " +
    CLEAN_PLATE +
    NO_TEXT_CLAUSE
  );
}
```

- [ ] **Step 4: Run the tests, verify they pass**

Run: `npx tsx --test tests/blog-image-prompts.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Find every importer of the old builders**

Run: `grep -rn "buildBlogHeroPrompt\|buildBlogThumbnailPrompt\|CLUSTER_SCENE\|isGiftArticle\|buildBlogHeroImage" src/ --include=*.ts --include=*.tsx`
Expected importers: `src/app/api/blog/[id]/image/route.ts` (and the definitions in `social-image.ts`). If any OTHER file imports these, update its import in this task too.

- [ ] **Step 6: Remove the moved code from `social-image.ts`**

In `src/lib/social-image.ts`, delete these now-duplicated members (they live in the new module): the `CLUSTER_SCENE` const, the `GIFT_KEYWORDS` const, the `isGiftArticle` function, the `CLEAN_PLATE` const, and the `buildBlogHeroPrompt` and `buildBlogThumbnailPrompt` functions. **Keep** everything else: `generateBlogHeroImage`, `generateBlogHeroImageWithRefs`, `extractBlogProducts`, `findCatalogProductImages`, `rehostImage`, the kie.ai `generateImage`, `STYLE`, `MEDIA_BUCKET`, types. If `STYLE` becomes unused after this, leave it (used by the social path) — confirm with the grep in Step 5.

- [ ] **Step 7: Point the route at the new module**

In `src/app/api/blog/[id]/image/route.ts`, the current import pulls the builders from `@/lib/social-image`:
```ts
import {
  generateBlogHeroImage,
  generateBlogHeroImageWithRefs,
  buildBlogHeroPrompt,
  buildBlogThumbnailPrompt,
  extractBlogProducts,
  findCatalogProductImages,
} from "@/lib/social-image";
```
Replace with two imports (builders from the new module, generators from social-image):
```ts
import {
  generateBlogHeroImage,
  generateBlogHeroImageWithRefs,
  extractBlogProducts,
  findCatalogProductImages,
} from "@/lib/social-image";
import { buildBlogHeroPrompt, buildBlogThumbnailPrompt } from "@/lib/blog-image-prompts";
```

- [ ] **Step 8: Typecheck + lint**

Run: `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → Expected: no output. (If it flags the old `buildBlogHeroPrompt(title, cluster, hasRefs)` call signature in the route, that's fixed in Task 5 — for now temporarily update the two route call sites to the new options form: `buildBlogHeroPrompt(title, cluster, { hasRefs })` and `buildBlogThumbnailPrompt(title, cluster, { hasRefs })` so this task stays green; Task 5 finalizes them with scenes.)
Run: `npm run lint` → Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/lib/blog-image-prompts.ts src/lib/social-image.ts src/app/api/blog/[id]/image/route.ts tests/blog-image-prompts.test.ts
git commit -m "refactor(blog): theme-driven image prompts in a pure, tested module

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Lazy scene backfill helper

**Files:**
- Modify: `src/lib/blog-generate.ts` (add `generateScenesForPost`)

- [ ] **Step 1: Add the helper near the other Claude code**

In `src/lib/blog-generate.ts`, after the `callClaude` function (and before the rendering section), add:
```ts
/**
 * Backfill scene briefs for a post that predates the scene fields. One small,
 * fast Claude call (short output → non-streaming is safe, well under 60s).
 * Returns null on any failure so callers fall back to the cluster scene.
 */
export async function generateScenesForPost(
  title: string,
  bodyText: string,
): Promise<{ thumbnail_scene: string; body_scene: string } | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const system =
    "You write vivid, specific photographic scene briefs for a premium drinks " +
    "magazine, in English. Reply with ONLY valid JSON: " +
    '{"thumbnail_scene":"...","body_scene":"..."}. ' +
    "thumbnail_scene = an atmospheric cover scene capturing the article's mood/place " +
    "(people allowed when fitting; leave the lower-left calm for a title). " +
    "body_scene = a scene showcasing the featured drinks in context. " +
    "No text/letters in the frame, no invented brands or logos.";
  const excerpt = bodyText.replace(/\s+/g, " ").trim().slice(0, 2000);
  const user = `Article title: ${title}\n\nArticle excerpt:\n${excerpt}`;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 500,
        temperature: 0.8,
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const parsed = JSON.parse(text.slice(start, end + 1)) as {
      thumbnail_scene?: string;
      body_scene?: string;
    };
    if (!parsed.thumbnail_scene || !parsed.body_scene) return null;
    return { thumbnail_scene: parsed.thumbnail_scene, body_scene: parsed.body_scene };
  } catch {
    return null;
  }
}
```

(`MODEL` and `ANTHROPIC_VERSION` are existing module constants — reuse them.)

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → Expected: no output.
Run: `npm run lint` → Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/blog-generate.ts
git commit -m "feat(blog): generateScenesForPost — backfill scenes for old posts

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Wire the image route — mood cover, themed body, lazy backfill

**Files:**
- Modify: `src/app/api/blog/[id]/image/route.ts`

- [ ] **Step 1: Select `doc` and import the backfill helper**

Add to the imports at the top of the route:
```ts
import { rerenderPost, generateScenesForPost } from "@/lib/blog-generate";
```
(`rerenderPost` is already imported — merge `generateScenesForPost` into that existing import line rather than duplicating.)

In the `blog_posts` select, add `doc`:
```ts
    .select("id, slug, title, cluster, status, body_html, doc")
```
And read it alongside the other row fields:
```ts
  const doc = (row as { doc: import("@/lib/blog-generate").BlogDoc | null }).doc ?? null;
```

- [ ] **Step 2: Resolve the two scenes (with lazy backfill)**

After `bodyHtml` is read and before the prompts are built, insert:
```ts
  // Prefer Claude's per-article scenes; backfill old posts that lack them.
  let thumbnailScene = doc?.thumbnail_scene ?? null;
  let bodyScene = doc?.body_scene ?? null;
  if (!thumbnailScene || !bodyScene) {
    const plain = bodyHtml.replace(/<[^>]+>/g, " ");
    const scenes = await generateScenesForPost(title, plain);
    if (scenes) {
      thumbnailScene = thumbnailScene ?? scenes.thumbnail_scene;
      bodyScene = bodyScene ?? scenes.body_scene;
      // Persist back into doc so we never pay for this twice.
      if (doc) {
        await sb
          .from("blog_posts")
          .update({ doc: { ...doc, thumbnail_scene: thumbnailScene, body_scene: bodyScene } } as never)
          .eq("id", postId);
      }
    }
  }
```

- [ ] **Step 3: Build the split prompts**

Replace the current prompt-building block:
```ts
  const hasRefs = refImageUrls.length > 0;
  const heroPrompt = buildBlogHeroPrompt(title, cluster, hasRefs);
  const thumbPrompt = buildBlogThumbnailPrompt(title, cluster, hasRefs);
```
with:
```ts
  const hasRefs = refImageUrls.length > 0;
  // Body image = themed scene + the real bottles (refs). Cover = pure mood scene
  // (no product refs) with the title composited on afterwards.
  const heroPrompt = buildBlogHeroPrompt(title, cluster, { scene: bodyScene, hasRefs });
  const thumbPrompt = buildBlogThumbnailPrompt(title, cluster, { scene: thumbnailScene });
```

- [ ] **Step 4: Generate cover WITHOUT refs**

Replace the parallel generation block:
```ts
  const coverTransform = (buf: Buffer) => composeBlogCover(buf, title);
  const [heroResult, thumbResult] = await Promise.all([
    hasRefs
      ? generateBlogHeroImageWithRefs(heroPrompt, heroKey, refImageUrls)
      : generateBlogHeroImage(heroPrompt, heroKey),
    hasRefs
      ? generateBlogHeroImageWithRefs(thumbPrompt, coverKey, refImageUrls, { transform: coverTransform })
      : generateBlogHeroImage(thumbPrompt, coverKey, { transform: coverTransform }),
  ]);
```
with (cover is always a plain mood generation — no refs):
```ts
  const coverTransform = (buf: Buffer) => composeBlogCover(buf, title);
  const [heroResult, thumbResult] = await Promise.all([
    hasRefs
      ? generateBlogHeroImageWithRefs(heroPrompt, heroKey, refImageUrls)
      : generateBlogHeroImage(heroPrompt, heroKey),
    generateBlogHeroImage(thumbPrompt, coverKey, { transform: coverTransform }),
  ]);
```

(The rest — `heroResult` error handling, `rerenderPost(postId, { heroUrl })`, storing `cover_image_url` — is unchanged.)

- [ ] **Step 5: Typecheck + lint**

Run: `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → Expected: no output.
Run: `npm run lint` → Expected: no errors.

- [ ] **Step 6: Build to confirm the route compiles in Next**

Run: `npm run build 2>&1 | tail -20`
Expected: build completes; the `api/blog/[id]/image` route is listed, no type errors. (If the pre-existing `blog-preview` stale type appears, it is unrelated; a clean build regenerates types from current routes.)

- [ ] **Step 7: Commit**

```bash
git add src/app/api/blog/[id]/image/route.ts
git commit -m "feat(blog): mood cover + themed body image, lazy scene backfill

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Before/after showcase HTML

**Files:**
- Create: `docs/blog/image-generation-showcase.html`

- [ ] **Step 1: Get the real "before" image URL for the cocktails post (best-effort)**

Try to read the existing cover so the showcase can embed a real "before":
```bash
grep -rn "supabase" .env 2>/dev/null | head -1   # confirm env present
```
If the Supabase MCP / service key is available, query:
`select slug, cover_image_url, title from blog_posts where slug = 'letni-kokteyli-za-parti'`
and note the `cover_image_url`. If unavailable, use a labeled grey placeholder box captioned "текущото изображение" — do not block on it.

- [ ] **Step 2: Create the showcase page**

Create `docs/blog/image-generation-showcase.html` — a self-contained page (same visual style as `docs/blog/preview.html`: sticky dark header, Merriweather via Google Fonts). For EACH of three example articles — "5 летни коктейла за всяко парти" (cluster Коктейли), "Уиски за подарък: 7 идеи" (cluster Подаръци и поводи), "Как да изберете розе за лятото" (cluster Вино и пенливо) — render a card with:

  - **Before** column: the OLD generic prompt string (hard-coded from the pre-change `social-image.ts`: `four premium spirits bottles arranged on a light marble surface with elegant glassware`) shown in a `<pre>`. For the cocktails article, embed the real `cover_image_url` from Step 1 (`<img>`), else a placeholder.
  - **After** column: an example `thumbnail_scene` and `body_scene` (written to match each article), the FINAL wrapped prompt (mirror the exact wrapping text from `buildBlogThumbnailPrompt` / `buildBlogHeroPrompt`), and a CSS **layout mockup**: a 3:2 box with a soft bottom scrim and the title set lower-left in Merriweather + a small circular logo bottom-right (mimicking `composeBlogCover`), plus a separate body-image box labeled "в тялото — с реалните бутилки".
  - **Variations**: 2–3 alternative `thumbnail_scene` strings per article in a small list, to show range.

  Add a top banner note (Bulgarian): real AI photos are generated on demand from the dashboard (paid step); this page shows the prompts, scenes and layout. Keep all copy in Bulgarian to match the product.

- [ ] **Step 3: Open it to eyeball**

Run: `powershell -c "Invoke-Item 'docs/blog/image-generation-showcase.html'"`
Expected: page opens; three article cards render with before/after columns, mockups, and variations; no broken layout.

- [ ] **Step 4: Commit**

```bash
git add docs/blog/image-generation-showcase.html
git commit -m "docs(blog): before/after image-generation showcase

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Final verification (after all tasks)

- [ ] `npx tsc --noEmit 2>&1 | grep -v "blog-preview"` → clean
- [ ] `npm run lint` → clean
- [ ] `npm test` → all tests pass (blog-standard + blog-image-prompts)
- [ ] `npm run build` → succeeds
- [ ] Open `docs/blog/image-generation-showcase.html` → renders correctly
- [ ] Tell the user the manual step: generate images on `letni-kokteyli-za-parti` from the dashboard to see real theme-driven output (this fires the paid gpt-image-2 + the backfill Claude call), then optionally drop the real "after" image into the showcase.

## Spec coverage check

| Spec section | Task |
|---|---|
| 1. Claude scene briefs | Task 1 |
| 2. BlogDoc carries fields | Task 2 |
| 3. Prompts use brief + fallback + people | Task 3 |
| 4. Route split (cover no-refs / body refs) | Task 5 |
| 5. Lazy backfill | Tasks 4 + 5 |
| 6. Showcase artifact | Task 6 |
