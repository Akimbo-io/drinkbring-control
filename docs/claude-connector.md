# Връзка с Claude

Таблото може да се ползва направо от Claude: в claude.ai (в браузъра), в Claude за компютър и в Claude Code. Питаш на български („колко струва Macallan 12 при конкурентите?“, „какво чака в За одобрение?“), а Claude чете от таблото и прави чернови вътре в него.

## Как се включва

Всеки човек има **свой таен линк**. Линкът прави собственик в **Настройки → Връзка с Claude → Създай връзка** (избира човека, името на връзката е името му). Линкът се показва **само веднъж**: копирай го веднага и го дай само на този човек, лично. Който има линка, работи по таблото с правата на този човек.

### claude.ai или Claude за компютър

1. Отвори **Настройки → Connectors** и избери **„Add custom connector“**.
2. Напиши име **DrinkBring** и постави линка в полето за адрес (URL).
3. Натисни **„Add“**. В нов чат включи DrinkBring от бутона с инструментите и питай на български.

### Claude Code

Един ред в терминала (линкът е твоят):

```bash
claude mcp add --transport http drinkbring https://drinkbring-dashboard.vercel.app/api/mcp/<твоят-линк>
```

## Примерни въпроси

- „Колко струва Chivas Regal 18 при конкурентите и какво предлага таблото за нашата цена?“
- „Намери продукт с Код 10234: има ли наличност и кога е променян?“
- „Какво чака в За одобрение? Покажи ми Възможните дубликати от последната партида.“
- „Маркирай редове r12 и r15 като дубликати.“
- „Намери снимки за ред r7 и направи трите снимки.“ (струва пари, Claude първо пита)
- „Какви разлики има в За редакция?“
- „Кои статии са чернови? Прочети ми №42 и смени SEO заглавието на ...“
- „Напиши чернова на статия за подаръци за Коледа с ключова дума уиски подарък.“ (струва пари)
- „Какво има в плана за социалните мрежи за следващата седмица? Направи чернова от слот 311.“
- „Какви са новините днес?“, „Колко пари има в баланса?“
- „Заяви промяна: искам бутон за експорт в Конкуренти.“

## Какво НЕ може (нарочно)

- да сменя цени (цените се сменят само ръчно в Конкуренти, една по една);
- да създава или променя продукти в магазина;
- да публикува статии или постове;
- да превключва режим „на живо“;
- да трие каквото и да е.

За тези неща Claude дава линк към съответния екран в таблото, където решава човек.

## Пари и Дневник

Инструментите с AI (снимки, описание, статия, пренаписване) харчат от баланса **точно колкото бутоните в таблото**. Claude трябва да пита преди да ги пусне. Всяко действие се записва в **Дневник** на човека, чийто е линкът, с отметка „via claude“. Дългите задачи (снимки, статии) се виждат и в лентата със задачи в таблото.

Ако партида от „За одобрение“ е отворена в браузъра, докато Claude я променя, презареди страницата, за да не презапишеш промяната.

## Как се спира линк

**Настройки → Връзка с Claude → Спри** до линка. Спира веднага, от следващия въпрос. Спрян линк не може да се пусне пак: направи нов. Ако спреш достъпа на човек в **Екип**, и неговите линкове спират да работят.

---

## Technical notes (English)

**Endpoint.** `POST /api/mcp/<token>` (`src/app/api/mcp/[token]/route.ts`), MCP Streamable HTTP in stateless JSON mode (`WebStandardStreamableHTTPServerTransport`, `sessionIdGenerator: undefined`, `enableJsonResponse: true`) from `@modelcontextprotocol/sdk` 1.32.1 (pinned). One server + transport per request, `runtime = "nodejs"`, `maxDuration = 300`, region fra1. GET/DELETE answer 405. `/api/mcp` is in `PUBLIC_ENDPOINTS` (`src/lib/supabase/middleware.ts`) because it authenticates itself.

**Auth model.** Token = `dbc_` + 32 random bytes (base64url). Only `sha256(token)` is stored, in `app_settings` key `mcp_tokens` (`{ version: 1, tokens: [{ id, hash, label, ownerUserId, ownerEmail, createdBy, createdAt, revoked, revokedAt, revokedBy }] }`), written with compare-and-swap on `updated_at`. Last use is a separate key per link, `mcp_token_used:<id>`, throttled to one write per 5 min per instance, so it can never overwrite a revoke. Lookup compares against every stored hash with `timingSafeEqual` (`src/lib/mcp/token-core.ts`). Unknown, malformed or revoked links, and links whose member is deactivated (`profiles.active = false`, checked on every request, fail closed), get HTTP 401 with a Bulgarian + English message. A light in-memory limiter allows 120 requests per minute per link (429 + `retry-after`). No DB migration. Note: `app_settings` is readable by any logged-in member (db/040 RLS), so the hashes are visible to them; a sha256 of a 256-bit random token cannot be reversed. Create (`POST /api/settings/mcp-tokens`) and revoke (`PATCH /api/settings/mcp-tokens/[id]`) are owner-only.

**Acting as the member.** Every tool runs inside `runAsActor()` (`src/lib/request-actor.ts`, AsyncLocalStorage). Inside it only: `getAuthUser()` / `getCurrentProfile()` return the member; `getSupabaseServerClient()` returns the service-role client (there is no user JWT to forward); `logActivity()` inserts into `activity_events` with `actor_user_id` = member and `metadata.via = "claude"`; `recordUsage()` charges through the existing `p_actor_user_id` path; `getRequester()` returns the member. Outside the context nothing changes. Actions call the existing route handlers in-process (`src/lib/mcp/route-call.ts`), so validation, `canAfford()` gates, metering and logging are the dashboard's own.

**Tools** (`src/lib/mcp/tools.ts` registry, `src/lib/mcp/deps.ts` implementations).
Read: `competitor_prices`, `find_product`, `catalog_approval_overview`, `catalog_review_rows`, `za_redakcia_list`, `blog_list`, `blog_read`, `social_plan`, `news_digest_today`, `credits_balance`, `job_status`, `catalog_photo_candidates`.
Draft (dashboard only): `catalog_generate_images` (paid, async), `catalog_generate_description` (paid, async; calls approve-product with the literal action `describe` only), `catalog_mark_rows`, `blog_create_draft` (paid, async), `blog_revise_draft` (paid, async), `blog_edit_text` (free exact replace / SEO fields through the editor's PATCH sanitiser), `social_draft_from_slot`, `create_change_request` (detects a missing `change_requests` table, db/056, and says so).

**Excluded on purpose:** price changes, CloudCart product create/update, publishing blog or social posts, live-mode switch, deletes, credit top-ups.

**Long jobs.** A row in `background_jobs` (db/036) with `kind` `mcp.*`, `payload.via = "claude"`, `created_by` = member. Work runs in `after()`; the catalog scene uses the kie.ai submit + poll pattern, and if it is still rendering when the in-request budget (~200 s) ends, the task id is parked in the job's `result` and `job_status` finishes it by polling (8-minute ceiling from `src/lib/scene-poll.ts`).

**Batches.** Review-row writes are a read-modify-write of `catalog_review_batches.state`, like the review screen's whole-state save. A browser tab with the same batch open can overwrite them on its next save; the tools tell the user to reload.

**Tests.** `scripts/_mcp-tokens.test.mts` (hash/verify/revoke/rate limit), `scripts/_mcp-server.test.mts` (registry, excluded actions, input validation, in-memory MCP client, actor context), `scripts/_mcp-http.test.mts` (401/429/405 and the HTTP handshake via `src/lib/mcp/handler.ts`). No network, no DB.
