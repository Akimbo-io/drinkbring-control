---
paths:
  - "src/lib/service-keys.ts"
  - "src/lib/anthropic.ts"
  - "src/lib/openai.ts"
  - "src/lib/kie.ts"
  - "src/lib/serpapi.mjs"
  - "src/lib/buffer.ts"
  - "src/lib/resend.ts"
  - "src/lib/gemini.ts"
  - "src/lib/brand-logo.ts"
  - "src/lib/cloudcart.ts"
  - "src/lib/own-keys.ts"
  - "src/lib/connections*.ts"
  - "src/components/settings/connections-*"
  - "src/app/api/settings/connections/**"
---

# Outside services

| Service | What for | The only file that calls it |
|---|---|---|
| CloudCart | the shop: products, prices, blog | `src/lib/cloudcart.ts` |
| Claude (Anthropic) | texts, proofreading, photo checks | `src/lib/anthropic.ts` |
| kie.ai | pictures (default) | `src/lib/kie.ts` |
| OpenAI | pictures and photo checks, when it has credit | `src/lib/openai.ts` |
| SerpAPI | paid photo and web search, last resort | `src/lib/serpapi.mjs` |
| Buffer | posting to Facebook, Instagram, TikTok | `src/lib/buffer.ts` |
| Resend | emails for „Заявки“ | `src/lib/resend.ts` |
| Gemini | voice notes typed out | `src/lib/gemini.ts` |
| Brandfetch | brand logos, optional | `src/lib/brand-logo.ts` |

- **Keys**: `await serviceKey("kie")`, never `process.env.…_API_KEY`. It is async: a forgotten `await` makes
  `!serviceKey(...)` always false, and the type check does not notice.
- **Whose key**: an owner can type an own key in `Настройки → Връзки`; it wins over the server key. Saved encrypted in
  `service_keys` (`db/060`) by `src/lib/own-keys.ts`, kept in memory up to 45 s. Never return or log a key, and never pass on
  a service's raw answer (SerpAPI sends back the key and the email): checks return only texts we wrote.
- **Own keys are sealed with `SUPABASE_SERVICE_ROLE_KEY`**: replace that setting (new Supabase project, rotated key) and no
  saved own key opens any more. Nothing stops (server keys are used, the page says so), but an owner must type them again.
- **Add a service**: key in `service-keys.ts`, an empty line in `.env.example`, one new file that calls it and has a free
  `check…Key()`, one entry each in `connections-info.ts` and `connections.ts`, and a line in the doorway rule in
  `scripts/_repo-rules.test.mjs`.
- **"Accepted" is not "has credit"**: OpenAI and Claude answer 200 with an empty account. kie answers HTTP 200 with
  `code: 401` for a wrong key; Resend and Gemini answer 400.
- **Swap a service** (other picture AI, other email sender): change only its file; keep the function names.
- `serpapi.mjs` and `web-search.mjs` are also loaded by plain Node, so they cannot import `.ts` files:
  the caller passes the key in.
