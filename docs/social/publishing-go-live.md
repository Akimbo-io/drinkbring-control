# Social publishing: go-live checklist

Approved posts are handed to Buffer, which publishes them on the connected
Facebook page, Instagram account and TikTok account (`src/lib/buffer.ts`,
`src/app/api/social/publish/route.ts`). Nothing else in the app talks to Meta
or TikTok, so there is no app review on our side. As of Sep 2026 the client
still posts by hand because the pieces below were never connected.

## A. Buffer account (the client, or us on a call with the page admin)

1. Buffer plan with room for three channels. In publish.buffer.com connect:
   the **Facebook Page** (a page, not a profile), the **Instagram
   business/creator account** linked to that page, and the **TikTok** account.
   The person who administers the pages logs in themselves; we never hold
   their passwords.
2. Exactly one channel per service. With two Instagram channels the route
   picks the first and only warns.
3. Each channel needs posting-time slots (Buffer "posting schedule"): a post
   approved without a date goes to the next free slot. Queue must not be paused.
4. Generate a personal API key at publish.buffer.com/settings/api. Keys expire
   (max one year): put the date in the calendar.
5. If the account has more than one organization, note the organization id.

## B. Vercel environment (Production and Preview, then redeploy)

- `BUFFER_API_KEY` = the key from A4 (required).
- `BUFFER_ORG_ID` only if A5 applies.
- `LIVE_MODE_LOCKED` must be absent or not `true`.
- `CRON_SECRET` must exist (it does; the digest and sync crons use it).
- `SOCIAL_PUBLISH_ENABLED` is dead: the live switch is the owner toggle in
  Настройки (`app_settings.live_mode`).

## C. Database

Apply `db/054_social_sync_cron.sql` in the Supabase SQL editor with the real
`CRON_SECRET` pasted in, then schedule `drinkbring-social-sync` every 30
minutes as the file says. This is what moves posts from „Насрочени" to
„Публикувани" (or „Неуспешни") after Buffer acts.

## D. In the dashboard, in this order

1. **Настройки → Buffer** must read „Свързан" with `канали: facebook,
   instagram, tiktok`. „Чака свързване" means the key works but no channel is
   connected yet. The channel list is cached five minutes per instance.
2. Still in test mode: **Социални → За одобрение → Преглед и одобрение** on one
   post, confirm. Expect the amber banner and „Симулация, би отишло в …
   Тренировъчен режим: нищо не е изпратено." That proves channel resolution
   end to end without publishing.
3. The owner flips **Настройки → Режим на таблото** to „на живо". This is
   one master switch: it also un-gates blog publishing and CloudCart price
   pushes, so make sure those are wanted too.
4. Approve one real post. Expect „Предадено за публикуване (№ …)", the row
   moves to „Насрочени", the post shows in Buffer's queue, and lands on the
   platform at the scheduled time. Within 30 minutes of it going live the row
   moves to „Публикувани" and Дневникът gets a `social.published` entry.
5. Reels: a 9:16 video posted to the Instagram channel is published as a
   Reel. Videos from the studio carry a poster frame; a video uploaded by hand
   has none, which Instagram tolerates.

## What to tell the client

- After connecting, publishing is: generate or upload → text → approve in the
  panel → it goes out at the chosen time. No more manual uploads.
- A failed hand-off (expired token, rejected video) now shows as „Неуспешен"
  with Buffer's reason in Дневника instead of vanishing.
- The Buffer key expires yearly; renewing it is a two-minute task on our side.
