---
paths:
  - "src/lib/*image*"
  - "src/lib/studio*"
  - "src/lib/badge.ts"
  - "src/lib/brand-logo.ts"
  - "src/lib/scene-poll.ts"
  - "src/lib/web-search.mjs"
  - "src/lib/vision-check.ts"
  - "src/app/api/catalog/generate-images/**"
  - "src/app/api/blog/**"
---

# Picture traps

- **Image/web search engines**: DuckDuckGo is blocked from Vercel's datacenter IPs (works locally),
  Bing is reachable but throttles quietly after a few quick requests, SerpAPI is the paid fallback and is
  skipped unless `SERPAPI_API_KEY` is set (`src/lib/image-search.ts`, `src/lib/web-search.mjs`).
  "Works on my machine, fails on Vercel" for photo search is usually this.
- **Catalog scene = kie.ai, async**: the review screen submits the Сцена render and polls every ~5 s (8 min ceiling,
  `src/lib/scene-poll.ts`, route modes `scene-submit`/`scene-poll`), so a busy kie queue can't time out a request.
  `CATALOG_AI_PROVIDER` (`kie` default, `openai` = gpt-image-2 first) picks the provider for the other AI slides;
  keep `kie` until the OpenAI account has credit again.
- **All AI images default to kie.ai** (since 28 Oct 2026): `src/lib/image-ai-provider.ts`, `imageAiProvider(area)`.
  `IMAGE_AI_PROVIDER` switches every area; `CATALOG_AI_PROVIDER` / `BLOG_AI_PROVIDER` / `SOCIAL_AI_PROVIDER` override
  one area. `openai` = gpt-image-2 first, kie fallback if OpenAI fails fast. kie renders can take >4 min, so blog
  hero + cover and social posts are async like the catalog scene: route mode `submit` returns a job, mode `poll`
  finishes it (`src/lib/blog-image-client.ts`, post-composer). The `blog-cover-heal` cron carries the job between
  runs in `cron_runs.summary.healed` and backs off a failing draft (1 h cooldown, max 3 failed tries per 24 h,
  `src/lib/cover-heal-backoff.ts`). Image errors reach the UI in Bulgarian via `imageErrorBg()` (`src/lib/image-error.ts`).
