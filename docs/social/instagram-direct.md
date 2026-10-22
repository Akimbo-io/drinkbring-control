# Instagram: директно публикуване (без Buffer)

Решение от 22 окт 2026: публикуваме само в Instagram, директно през Meta. TikTok не се ползва, Facebook не е нужен
(ако искате постът да излиза и във Facebook, включете "споделяне във Facebook" в настройките на Instagram профила,
Accounts Center).

## Как работи

1. Постът се одобрява в `/social` както досега (бутонът минава през същия диалог за преглед).
2. Без избран час: снимката излиза веднага. Видео (Reel) се обработва от Instagram няколко минути и излиза на следващото
   пускане на cron-а.
3. С избран час: постът чака в "Насрочени" и излиза при първото пускане на cron-а след този час
   (Instagram няма собствено насрочване през API).
4. Резултатът (публикувано / грешка с причина) се вижда в Дневника и в статуса на поста.

Пази се режимът на таблото: в тренировъчен режим нищо не излиза, само се записва какво би излязло.

Технически: `src/lib/instagram.ts` (API), `src/lib/instagram-queue.ts` (опашка), клон в
`src/app/api/social/publish/route.ts`, cron `src/app/api/cron/social-sync/route.ts`.
Снимките се преобразуват в JPEG (Instagram не приема PNG) и се качват в `media/social/<id>/instagram.jpg`.

## Еднократна настройка (прави се от админа на Business Manager-а, ~20 мин)

1. Instagram профилът трябва да е професионален (Business или Creator) и свързан с Facebook страницата на DrinkBring.
2. В developers.facebook.com: нова апликация тип Business, собственост на Business Manager-а на DrinkBring.
   Добавете продукта "Instagram" (вариант с Facebook Login).
3. В Business Manager: Users -> System users -> нов system user (Admin). Дайте му достъп до апликацията и до
   Instagram профила. Generate token със scope-ове: `instagram_basic`, `instagram_content_publish`,
   `pages_show_list`, `pages_read_engagement`, `business_management`. Този токен не изтича.
   Понеже апликацията и профилът са на същия бизнес, не е нужна проверка от Meta (App Review).
4. Instagram account id: `GET https://graph.facebook.com/v23.0/me/accounts?fields=instagram_business_account`
   с токена; числото в `instagram_business_account.id`.
5. Във Vercel (Settings -> Environment Variables, Production): `INSTAGRAM_USER_ID` и `INSTAGRAM_ACCESS_TOKEN`.
   Redeploy. В `/settings` картата "Instagram" трябва да покаже `профил @...`.
6. Cron (Supabase SQL editor): пуснете `db/054_social_sync_cron.sql`, като замените `<CRON_SECRET>` със стойността
   от Vercel. За по-точни часове насрочете на 10 минути вместо 30:

   ```sql
   select cron.schedule('drinkbring-social-sync', '*/10 * * * *', $job$ select public._social_sync_fire(); $job$);
   ```

## Ограничения

- Instagram позволява до 100 публикации през API на 24 часа.
- Пост без снимка или видео не може да излезе в Instagram.
- Карусели (няколко снимки в един пост) не се поддържат засега: излиза първата визия.
