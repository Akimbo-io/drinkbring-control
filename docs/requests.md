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
- **Voice notes**: the form and every reply can carry a recorded note
  (`VoiceRecorder`, browser MediaRecorder: webm on Chrome/Firefox, mp4 on
  Safari and iPhone, up to 3 minutes, uploaded through the same signed-upload
  route). A note may replace the written description. With `GEMINI_API_KEY`
  set, the server transcribes it to Bulgarian (`transcribeVoice`,
  `gemini-2.5-flash`) and shows the text under the player; without the key the
  audio still plays. Columns from `db/057`.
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
