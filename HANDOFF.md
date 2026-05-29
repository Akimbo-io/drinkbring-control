# Handoff — Content Studio (DrinkBring control panel)

For: Nicky
From: Valentin (built with Claude Code)

## TL;DR
We built an AI **Content Studio** inside the DrinkBring control panel. Today it
generates a narrated, captioned 9:16 video from a product, with one click, and
plays it back in the dashboard. The full generation pipeline (images, voice,
music, assembly) is included and runnable.

**Your job:** generalise this from "one shop, video only" into
**multi-business content generation + multi-account publishing**. Any business
in the panel should be able to generate content (static image, slides, carousel,
or video) and publish it to that business's connected social accounts
(Facebook, Instagram, TikTok, YouTube, etc.). Details and a suggested
architecture are in the last section.

---

## What's in this PR

### 1. Dashboard screen — "Видео студио" (`/studio`)
- Nav item added (`src/components/layout/nav-config.ts`, i18n keys in
  `src/lib/i18n.ts`).
- Page: `src/app/(dashboard)/studio/page.tsx` — server component, lists the
  Japanese-whisky products and passes them to the client studio.
- UI: `src/components/studio/video-studio.tsx` — product grid; each card has a
  **Генерирай видео** button. Clicking runs a staged generation animation
  (script -> frames -> voice -> music -> render) then plays the finished video
  in a 9:16 player with **download** and **regenerate**.
- The demo creative is preloaded at `public/studio/yoichi-taketsuru.mp4`.
  (Right now every product's button reveals this one creative — see "preloaded
  vs live" below.)

### 2. The generation pipeline — `tools/content-studio/`
Four scripts (kie.ai images + ElevenLabs voice/music + ffmpeg assembly +
caption burn-in), the storyboards, the fonts, and the fully generated first
creative (the Nikka Taketsuru / Yoichi Japanese-whisky origin story). See
`tools/content-studio/README.md` to run it end to end. It is cheap (cents of
kie.ai images + ElevenLabs characters, no paid video model) and the music is
AI-generated so it is copyright-free.

---

## Running it locally

### Dashboard
```bash
pnpm install
pnpm dev            # currently runs on port 3101
```
Auth: with Supabase env unset it gates on a demo cookie. Set `dl_demo=1` for
`localhost` to get in, or configure `NEXT_PUBLIC_SUPABASE_URL` /
`NEXT_PUBLIC_SUPABASE_ANON_KEY`. Then open **Видео студио** in the sidebar.

### Pipeline
See `tools/content-studio/README.md`. Needs `KIE_API_KEY` and
`ELEVENLABS_API_KEY` env vars (template in `tools/content-studio/.env.example`).
**Valentin will send you the keys separately — they are intentionally not in the
repo.**

---

## Preloaded vs live generation (current limitation)
The button currently plays a pre-rendered video. The pipeline scripts that make
a real video exist and work, but they are not yet wired behind the button as a
live job. Wiring that up (an API route that runs the four steps for the chosen
product and streams progress) is the natural first task, and it overlaps with
the multi-business work below.

---

## YOUR MAIN TASK: multi-business content + multi-account publishing

Generalise the studio so the panel manages content for **multiple businesses**,
each with **multiple connected social accounts**, across **multiple content
types**.

### Content types to support
1. **Static** image (single post)
2. **Slides** (a sequence / story)
3. **Carousel** (multi-image post)
4. **Video** (what exists today)

### Suggested data model
```
Business        id, name, brand assets (logo, palette, voice/tone)
SocialAccount   id, business_id, platform (facebook|instagram|tiktok|youtube|...),
                handle, access_token (encrypted), token_expiry, status
ContentJob      id, business_id, product_ref, type (static|slides|carousel|video),
                status (queued|generating|ready|failed), output_asset_url(s), prompt/storyboard
Publication     id, content_job_id, social_account_id, platform_post_id,
                status (scheduled|published|failed), scheduled_at, published_at
```

### Suggested flow in the UI
- Add a **business selector** at the top of the studio (and across the panel).
- Generation screen: pick **content type** (tabs: Static / Slides / Carousel /
  Video), pick product, Generate. Reuse the existing generating-modal UX.
- After a job is **ready**: a **publish** step where the user multi-selects which
  of that business's connected accounts to post to, writes a caption, optionally
  schedules, and publishes.

### Publishing layer (one adapter per platform)
Keep generation and publishing separate. A `publish(account, asset, caption)`
interface with platform adapters:
- **Facebook Pages / Instagram** — Meta Graph API (Pages + IG Content Publishing).
  Note: there are existing Meta integration safety rules in this org's playbook
  (per-customer Meta App, System User tokens, default-paused, audit logging,
  rate limiting) — apply the same posture here.
- **TikTok** — Content Posting API (OAuth, video upload).
- **YouTube** — YouTube Data API v3 (resumable upload, Shorts via <=60s 9:16).
- Each business connects its own accounts via OAuth; store tokens encrypted,
  refresh on expiry, and write an audit-log row on every publish.

### Reuse from this PR
- The studio UI shell, card grid, generating-modal, and 9:16 player.
- The pipeline in `tools/content-studio/` as the **video** content-type engine.
  For static/slides/carousel, the same kie.ai image step produces the assets;
  you mostly skip the ffmpeg video assembly.

---

## Known issues / notes
- **Pre-existing bug (not introduced here):** `src/app/(dashboard)/social/page.tsx`
  references an undefined `channelMeta` and throws. Worth fixing while you are in
  the social area.
- **Repo size:** the generated assets in `tools/content-studio/assets/` are
  committed so you have the real artifacts (~140MB). For production, move
  generated media to object storage and gitignore the asset folder.
- **Secrets:** scripts read keys from env only. Do not hardcode keys.

## Open questions for Valentin
- Which businesses ship first, and which platforms are priority (Meta first?).
- Where should generated media live (Supabase storage vs S3)?
- Do we need post scheduling in v1, or publish-now only?
