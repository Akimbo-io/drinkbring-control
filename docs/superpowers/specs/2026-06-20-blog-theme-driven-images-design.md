# Theme-driven blog images — design

**Date:** 2026-06-20
**Status:** Design (awaiting user approval before planning)
**Area:** DrinkBring blog agent (Agent 03) — image generation

## Problem

Blog images come out generic and disconnected from the article. The latest post,
"5 летни коктейла за всяко парти" (`letni-kokteyli-za-parti`), got a plain glass
of liquid as its main image instead of anything that evokes a summer party.

Root cause is structural, not a one-off:

1. **Scenes are keyed on the broad cluster, not the article.** `CLUSTER_SCENE` in
   `src/lib/social-image.ts` maps `уиски`, `вино`, `джин`… to a fixed still-life.
   There is **no `коктейли` key**, so a cocktails article fell through to the
   default: *"premium spirits bottles on a marble surface with elegant glassware."*
2. **Every scene is a static product still-life.** Even on a hit, the image is
   "bottles on a surface," never a mood or setting.
3. **People are forbidden.** Both prompts end with "no people, no faces," so a
   party article cannot look like a party.

## Decisions (confirmed with the user)

| # | Decision | Choice |
|---|----------|--------|
| 1 | Image style | **Hybrid** — cover = atmospheric mood scene (sells the click); body = themed image that can show the real bottles |
| 2 | Scene source | **Claude writes it** — the article-writing call also returns two scene briefs; no extra API cost |
| 3 | Image count | **Two per post** — 1 cover (with title text) + 1 body image (no text), near the top |
| 4 | People | **Allowed, including faces** — with prompt guidance to reduce AI artifacts; accept occasional bad hands/faces as a tuning problem |

## Architecture

The article-generation step and the image-generation step are already separate
(article first → stored as `doc` jsonb; images generated later, on demand, by
`POST /api/blog/[id]/image`). The scene briefs bridge them: Claude writes them at
article time, they ride inside `doc`, the image step reads them back. **No DB
migration** — `doc` jsonb already persists arbitrary fields.

```
Article generation (Claude)                 Image generation (on demand)
─────────────────────────────              ──────────────────────────────
buildSystemPrompt + buildUserBrief          read blog_posts.doc
   ↓ (Claude returns JSON, now incl.        ┌─ thumbnail_scene ─┐
     thumbnail_scene + body_scene)          │                   │
   ↓                                        ▼                   ▼
blog_posts.doc  ──────────────────────►  COVER prompt        BODY prompt
   (jsonb, already stored)                (mood, NO refs)     (scene + real
                                          + title baked on     bottle refs)
                                          via composeBlogCover  via /edits
                                                ↓                   ↓
                                          cover_image_url      rerenderPost →
                                          (listing/social)     body_html hero
```

## Components & changes

### 1. `src/lib/blog-standard.ts` — extend the Claude contract

`buildSystemPrompt`: add two fields to the JSON format and a rule describing them.

- New JSON fields (top level, alongside `meta_description`, `tags`):
  - `"thumbnail_scene": "…"` — a vivid photo brief for the **cover**: place, time
    of day, lighting, props, mood that match THIS article. May include people
    (a bartender, guests) when they fit. **Leave the lower-left calm** so the
    title can be overlaid. No text/letters in the scene, no brand names/labels.
  - `"body_scene": "…"` — a photo brief for one **in-article** image: a setting
    that showcases the featured drinks/bottles in context. No text.
- New rule (Bulgarian, in the ТВЪРДИ ПРАВИЛА block): explain both fields,
  stress *mood and setting over a bare product shot*, no on-image text, no
  invented brand labels (real bottles are added from catalog photos in code).

`buildUserBrief`: one line reminding the model to ground the scenes in the
article's season/occasion (it already has `season.themes` / `season.occasions`).

### 2. `src/lib/blog-generate.ts` — carry the fields through

- `BlogDoc` type gains `thumbnail_scene?: string` and `body_scene?: string`.
- No other change here: `generateBlogPost` already stores the whole `doc`, so the
  scenes persist automatically. `renderArticle` ignores them (they are inputs to
  the image step, not the HTML).

### 3. `src/lib/social-image.ts` — prompts use the brief, fallback stays

- `buildBlogHeroPrompt(title, cluster, hasRefs, scene?)` — **body image**. If
  `scene` (the `body_scene`) is present, wrap it in the quality scaffolding
  (camera, bright editorial lighting, palette) instead of `CLUSTER_SCENE`. With
  refs, still instruct "feature the exact reference bottles."
- `buildBlogThumbnailPrompt(title, cluster, hasRefs, scene?)` — **cover**. Use
  `thumbnail_scene` when present; keep `CLEAN_PLATE` (calm lower-left for the
  title). Generated as a mood scene; see route change — cover uses **no refs**.
- **People:** replace the "no people, no faces" clause with guidance that allows
  them — "people welcome when they suit the scene; show them candidly and
  mid-action, naturally framed, with correct hands and faces." Keep "no text,
  no watermarks, no logos."
- **Fallback safety net:** add a `коктейли` entry to `CLUSTER_SCENE` and a small
  season modifier (summer → golden-hour/poolside, winter → fireside, etc.) so
  posts WITHOUT scene briefs (old posts) still get a theme-appropriate fallback
  instead of the generic default.

### 4. `src/app/api/blog/[id]/image/route.ts` — orchestrate the split

- Add `doc` to the `select` so `thumbnail_scene` / `body_scene` are available.
- **Cover:** `buildBlogThumbnailPrompt(title, cluster, false, doc.thumbnail_scene)`
  → `generateBlogHeroImage` (NO refs) with the `composeBlogCover` transform
  (title + logo baked on). Pure mood scene.
- **Body:** `buildBlogHeroPrompt(title, cluster, hasRefs, doc.body_scene)` →
  `generateBlogHeroImageWithRefs` when catalog photos matched (real bottles),
  else `generateBlogHeroImage`. Injected into `body_html` by `rerenderPost`
  (unchanged).
- This is the one behavioural change to today's flow: the **cover no longer uses
  product refs** (it's a mood scene); the **body image keeps them** (real bottles).

### 5. Existing posts — automatic lazy backfill (in scope)

Posts written before this change have no scene briefs. Rather than a manual step,
the image route backfills them **lazily and transparently**:

- New helper in `blog-generate.ts`: `generateScenesForPost(title, bodyText)` →
  one cheap, focused Claude call (reusing the existing streaming `callClaude`
  infra) that returns `{ thumbnail_scene, body_scene }` only.
- In `api/blog/[id]/image/route.ts`: if `doc.thumbnail_scene` / `doc.body_scene`
  are missing, call the helper, **merge the scenes back into `doc`** (persisted),
  then proceed to image generation with them.
- If that call fails, fall back to `CLUSTER_SCENE` + season modifier (never a
  hard failure).

Net effect: regenerating images on `letni-kokteyli-za-parti` (or any old post)
gives it a fully Claude-authored scene automatically, with no separate endpoint
or button.

### 6. Showcase artifact (deliverable)

An HTML page (`docs/blog/image-generation-showcase.html`, sibling of
`preview.html`) demonstrating the change for a few representative articles
(summer cocktails, whisky-gift roundup, rosé-summer guide):

- **Before:** the old generic prompt (cluster still-life). For
  `letni-kokteyli-za-parti`, embed the *real* current image as the live "before"
  (fetched read-only from the storefront/CDN — no cost).
- **After:** the Claude `thumbnail_scene` / `body_scene` + the final wrapped
  prompt, plus a **layout mockup** of the cover (mood-scene area + baked title)
  and the body-image placement.
- **Variations:** 2-3 alternative scene briefs per article to show range.

The agent does **not** generate real AI photos (client cost / standing
guardrail). The page shows prompts, scene text, the real "before," and layout
mockups; once the user authorizes, real "after" samples can be generated from
the dashboard and dropped in.

## Anti-hallucination

Scene briefs are creative, not factual, so the catalog-truth guarantee is
unaffected. The contract explicitly forbids invented brand names/labels in the
scene text; the only real product imagery comes from catalog photos via `/edits`
on the body image. Product cards, prices and URLs are unchanged.

## Error handling

- Missing scene brief → fall back to `CLUSTER_SCENE` + season modifier (never a
  hard failure).
- Cover generation failure → existing behaviour (hero reused as thumbnail).
- Body generation failure → existing 502 path; thumbnail failure stays non-fatal.
- `/edits` (refs) failure → existing fallback to plain `generations`.

## Testing

- **Deterministic, no API cost:** unit-check `buildBlogHeroPrompt` /
  `buildBlogThumbnailPrompt` — given a scene brief they embed it; given none they
  fall back to `CLUSTER_SCENE` (including the new cocktails key); the people
  clause is present and the "no people" clause is gone.
- **Contract check:** `buildSystemPrompt` output contains `thumbnail_scene` and
  `body_scene` in the JSON example and the rule text.
- **Backfill helper:** `generateScenesForPost` returns a `{ thumbnail_scene,
  body_scene }` object; verify the merge into `doc` is non-destructive (keeps the
  rest of the doc intact). The Claude call itself is exercised in manual testing.
- **Manual (paid — user-triggered, per the standing guardrail):** generate one
  real draft and one real image set from the dashboard to eyeball quality. The
  agent does not fire gpt-image-2 (client cost).

## Out of scope

- Multiple per-section body images (decided: two images total).
- Changing the cover title font (Cormorant Garamond in `composeBlogCover` stays).
- The kie.ai social-image path (`generateImage`) — untouched.
- Any DB migration (none needed).
