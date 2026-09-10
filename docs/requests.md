# Change requests ("Заявки")

The client's team files bugs, changes and ideas from inside the panel; Anchor
Media decides before anything is built.

- **Filing**: the floating "Заяви промяна" button (`RequestButton`, mounted in
  the dashboard layout) on every screen. Kind (грешка / промяна / идея),
  title, description, "спешно", optional screenshot (uploaded through the
  existing signed-upload route into the `studio` bucket). The current page is
  captured automatically. `POST /api/requests`.
- **Review**: `/requests` lists them (filters: отворени, нови, в работа,
  готови, отказани). `/requests/[id]` shows the request, the screenshot and
  the thread. The Anchor team sees the decision box (Приеми / В работа /
  Готово / Откажи + note) — `PATCH /api/requests/[id]`, Anchor only. Everyone
  can reply in the thread — `POST /api/requests/[id]/comments`.
- **Who is Anchor**: emails in `ANCHOR_TEAM_EMAILS` (comma-separated). Default
  is Valentin's address; add Nikola's on Vercel.
- **Status flow**: new → accepted / rejected → in_progress → done; done and
  rejected can be reopened to accepted. Enforced in `canTransition()`.
- **Notifications**: every new request is a Дневник entry (`request.new`) and
  a sidebar badge on „Заявки" (count of new). If `RESEND_API_KEY` and
  `REQUESTS_FROM` (or `DIGEST_FROM`) are set, the Anchor team also gets an
  email with a link; otherwise nothing is sent and nothing breaks.
- **DB**: `db/056_change_requests.sql` (`change_requests`,
  `change_request_comments`; read for logged-in members, service-role writes).

Tests: `npx tsx --test scripts/_change-requests.test.mts`.
