---
paths:
  - "src/lib/social-*"
  - "src/lib/blog-*"
  - "src/lib/buffer.ts"
  - "src/components/social/**"
  - "src/components/blog/**"
  - "src/app/api/social/**"
  - "src/app/api/blog/**"
  - "docs/social/**"
  - "docs/blog/**"
  - "src/lib/news*"
  - "src/lib/digest.ts"
---

# Social, blog and digest traps

- **Calendar docs are stale**: `docs/social/content-plan.md` describes an old Mon/Thu cadence. The truth is
  `buildCalendar()` in `src/lib/social-calendar.ts`. `docs/blog/*` describe an older Python generator; the live
  blog code is `src/lib/blog-*.ts`.
- **News digest is not emailed**: it shows on `/digest` and the Pulse card. `RESEND_API_KEY` is used only
  for change-request emails (`src/lib/change-requests.ts`).
- **Leva prices** in captions are computed from the euro price (× 1.95583) by `fixLevaPrices()`; the AI used to double them.
- **A draft made from a plan slot** creates one `social_posts` row per channel; the slot links only the first.
- **Text sent to the shop blog** goes through `blog-polish.ts` and `blog-text.ts`, which runs last (dash style " – ").
