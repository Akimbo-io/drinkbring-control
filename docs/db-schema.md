# Database: what it looks like now

GENERATED from the live database by `pnpm db:schema`. Do not edit by hand.
`key` = primary key, `-> table.column` = link to another table, `required` = cannot be empty.

35 tables and views. Change them only with a new `db/0NN_*.sql` file, applied by hand.

## activity_events

| column | type | notes |
|---|---|---|
| id | bigint | key |
| actor_user_id | uuid |  |
| action | text | required |
| entity_type | text |  |
| entity_id | text |  |
| entity_label | text |  |
| url | text |  |
| summary | text |  |
| before_text | text |  |
| after_text | text |  |
| mode | text |  |
| status | text |  |
| metadata | jsonb | required |
| created_at | timestamp with time zone | required, default now() |

## app_settings

| column | type | notes |
|---|---|---|
| key | text | key |
| value | jsonb | required |
| updated_at | timestamp with time zone | required, default now() |
| updated_by | uuid |  |

## background_jobs

| column | type | notes |
|---|---|---|
| id | text | key |
| kind | text | required |
| status | queued / running / ready / failed / cancelled | required, default queued |
| label | text |  |
| payload | jsonb |  |
| result | jsonb |  |
| entity_type | text |  |
| entity_id | text |  |
| progress | text |  |
| error_message | text |  |
| created_by | uuid |  |
| created_at | timestamp with time zone | required, default now() |
| started_at | timestamp with time zone |  |
| finished_at | timestamp with time zone |  |
| updated_at | timestamp with time zone | required, default now() |

## blog_posts

| column | type | notes |
|---|---|---|
| id | bigint | key |
| slug | text | required |
| title | text | required |
| keyword | text | required |
| post_type | text | required |
| cluster | text |  |
| category | text |  |
| tags | jsonb | required |
| author | text | required, default DrinkBring |
| meta_title | text |  |
| meta_description | text |  |
| excerpt | text |  |
| doc | jsonb | required |
| body_html | text | required |
| cover_image_url | text |  |
| status | draft / in_review / published | required, default draft |
| source | text | required, default ai |
| warnings | jsonb | required |
| word_count | integer | required, default 0 |
| brief | jsonb | required |
| model | text |  |
| cloudcart_post_id | bigint |  |
| published_at | timestamp with time zone |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## catalog_review_batches

| column | type | notes |
|---|---|---|
| id | uuid | key, default gen_random_uuid() |
| title | text | required |
| file_name | text |  |
| note | text |  |
| state | jsonb | required |
| total_count | integer | required, default 0 |
| done_count | integer | required, default 0 |
| remaining_count | integer | required, default 0 |
| created_by | uuid |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## change_request_comments

| column | type | notes |
|---|---|---|
| id | bigint | key |
| request_id | bigint | -> change_requests.id, required |
| author_user_id | uuid |  |
| author_name | text |  |
| author_email | text |  |
| is_anchor | boolean | required, default false |
| body | text | required |
| created_at | timestamp with time zone | required, default now() |
| voice_url | text |  |
| voice_transcript | text |  |

## change_requests

| column | type | notes |
|---|---|---|
| id | bigint | key |
| kind | bug / change / idea | required, default change |
| status | new / accepted / in_progress / done / rejected | required, default new |
| title | text | required |
| body | text | required |
| page_path | text |  |
| page_title | text |  |
| screenshot_url | text |  |
| priority | text | required, default normal |
| author_user_id | uuid |  |
| author_name | text |  |
| author_email | text |  |
| decision_note | text |  |
| decided_by_email | text |  |
| decided_at | timestamp with time zone |  |
| done_at | timestamp with time zone |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |
| voice_url | text |  |
| voice_transcript | text |  |

## cloudcart_webhook_events

| column | type | notes |
|---|---|---|
| id | bigint | key |
| event | text | required |
| cc_id | text |  |
| payload | jsonb | required |
| signature_ok | boolean | required |
| processed | boolean | required, default false |
| process_error | text |  |
| received_at | timestamp with time zone | required, default now() |
| processed_at | timestamp with time zone |  |

## competitor_prices

| column | type | notes |
|---|---|---|
| id | bigint | key |
| product_id | bigint | -> products.id, required |
| shop_id | text | -> competitor_shops.id, required |
| scrape_date | date | required, default CURRENT_DATE |
| price | numeric |  |
| currency | text | required, default BGN |
| url | text |  |
| match_confidence | numeric |  |
| raw_name | text |  |
| raw_volume_ml | integer |  |
| observed_at | timestamp with time zone | required, default now() |
| in_stock | boolean | required, default true |

## competitor_prices_latest (view, read only)

| column | type | notes |
|---|---|---|
| product_id | bigint | -> products.id |
| shop_id | text | -> competitor_shops.id |
| scrape_date | date |  |
| price | numeric |  |
| currency | text |  |
| url | text |  |
| match_confidence | numeric |  |
| in_stock | boolean |  |

## competitor_priority_products

| column | type | notes |
|---|---|---|
| product_id | bigint | key, -> products.id |
| rank | integer | required |
| source_name | text |  |
| added_at | timestamp with time zone | required, default now() |

## competitor_products_raw

| column | type | notes |
|---|---|---|
| id | bigint | key |
| shop_id | text | -> competitor_shops.id, required |
| url | text | required |
| name | text | required |
| price | numeric |  |
| currency | text | required, default BGN |
| volume_ml | integer |  |
| abv | numeric |  |
| brand | text |  |
| category | text |  |
| image | text |  |
| raw | jsonb |  |
| scraped_at | timestamp with time zone | required, default now() |
| matched_product_id | bigint | -> products.id |
| match_confidence | numeric |  |
| matched_at | timestamp with time zone |  |
| in_stock | boolean | required, default true |

## competitor_shops

| column | type | notes |
|---|---|---|
| id | text | key |
| name | text | required |
| domain | text | required |
| url | text |  |
| country | text | default BG |
| scraper | text |  |
| active | boolean | required, default true |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## content_plan_slots

| column | type | notes |
|---|---|---|
| id | bigint | key |
| plan_id | bigint | -> content_plans.id, required |
| slot_at | timestamp with time zone | required |
| channels | text[] | required |
| kind | photo / video / carousel | required, default photo |
| product_id | bigint | -> products.id |
| product_name | text |  |
| theme | text |  |
| caption | text |  |
| visual_brief | text |  |
| audience | text |  |
| rationale | text |  |
| status | planned / drafted / skipped | required, default planned |
| post_id | bigint | -> social_posts.id |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## content_plans

| column | type | notes |
|---|---|---|
| id | bigint | key |
| month | date | required |
| status | text | required, default draft |
| lead | text |  |
| themes | jsonb | required |
| model | text |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## credit_account

| column | type | notes |
|---|---|---|
| id | smallint | key, default 1 |
| balance_credits | bigint | required, default 0 |
| updated_at | timestamp with time zone | required, default now() |

## credit_ledger

| column | type | notes |
|---|---|---|
| id | bigint | key |
| actor_user_id | uuid |  |
| kind | text | required |
| action | text | required |
| credits | bigint | required |
| balance_after | bigint | required |
| raw_usd | numeric |  |
| raw_eur | numeric |  |
| entity_type | text |  |
| entity_id | text |  |
| entity_label | text |  |
| note | text |  |
| metadata | jsonb | required |
| created_at | timestamp with time zone | required, default now() |

## cron_runs

| column | type | notes |
|---|---|---|
| id | bigint | key |
| started_at | timestamp with time zone | required |
| finished_at | timestamp with time zone | required |
| duration_ms | integer | required |
| ok | boolean | required |
| summary | jsonb | required |
| created_at | timestamp with time zone | required, default now() |

## export_leads

| column | type | notes |
|---|---|---|
| id | bigint | key |
| market_id | text | -> export_markets.id |
| company | text | required |
| contact_name | text |  |
| email | text |  |
| phone | text |  |
| stage | new / qualifying / sample_sent / negotiation / won / lost | required, default new |
| value_eur | numeric |  |
| notes | text |  |
| next_action | text |  |
| next_action_at | timestamp with time zone |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## export_markets

| column | type | notes |
|---|---|---|
| id | text | key |
| name | text | required |
| flag_emoji | text |  |
| notes | text |  |
| active | boolean | required, default true |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## mail_messages

| column | type | notes |
|---|---|---|
| id | bigint | key |
| external_id | text |  |
| from_email | text | required |
| from_name | text |  |
| subject | text |  |
| preview | text |  |
| body | text |  |
| category | order / supplier / complaint / inquiry / marketing / other | required, default other |
| status | unread / read / replied / archived | required, default unread |
| importance | integer | default 0 |
| received_at | timestamp with time zone | required |
| ai_summary | text |  |
| ai_action | text |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## news_digests

| column | type | notes |
|---|---|---|
| id | bigint | key |
| digest_date | date | required |
| lead_md | text | required |
| items | jsonb | required |
| sources | jsonb | required |
| items_scanned | integer | required, default 0 |
| model | text |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## price_push_log

| column | type | notes |
|---|---|---|
| id | bigint | key |
| product_id | bigint | -> products.id |
| cloudcart_id | bigint | required |
| variant_id | bigint | required |
| status | dry_run / pushed / reverted / failed / rejected | required |
| dry_run | boolean | required, default false |
| previous_price_eur | numeric |  |
| pushed_price_eur | numeric |  |
| lowest_competitor_eur | numeric |  |
| http_status | integer |  |
| error_message | text |  |
| user_id | uuid |  |
| created_at | timestamp with time zone | required, default now() |

## price_suggestion_dismissals

| column | type | notes |
|---|---|---|
| id | bigint | key |
| product_id | bigint | -> products.id, required |
| shop_id | text | -> competitor_shops.id, required |
| dismissed_at | timestamp with time zone | required, default now() |
| reason | text |  |
| dismissed_by | uuid |  |
| kind | text | required, default skip |

## product_availability_counts (view, read only)

| column | type | notes |
|---|---|---|
| name | text |  |
| count | bigint |  |

## product_brand_counts (view, read only)

| column | type | notes |
|---|---|---|
| name | text |  |
| count | bigint |  |

## product_category_counts (view, read only)

| column | type | notes |
|---|---|---|
| name | text |  |
| count | bigint |  |

## product_description_status (view, read only)

| column | type | notes |
|---|---|---|
| total | bigint |  |
| with_description | bigint |  |
| without_description | bigint |  |

## products

| column | type | notes |
|---|---|---|
| id | bigint | key |
| url | text | required |
| sku | text |  |
| name | text | required |
| description | text |  |
| category | text |  |
| brand_name | text |  |
| brand_url | text |  |
| brand_image | text |  |
| image | text |  |
| price | numeric |  |
| currency | text | default EUR |
| availability | text |  |
| release_date | timestamp with time zone |  |
| weight_kg | numeric |  |
| scraped_at | timestamp with time zone | required |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |
| ai_description | text |  |
| ai_enriched_at | timestamp with time zone |  |
| cloudcart_id | bigint |  |
| cloudcart_pushed_at | timestamp with time zone |  |
| cloudcart_synced_at | timestamp with time zone |  |
| cloudcart_raw | jsonb |  |
| approved_text | text |  |
| approved_at | timestamp with time zone |  |
| discount_price | numeric |  |
| discount_synced_at | timestamp with time zone |  |
| ai_subheading | text |  |
| approved_subheading | text |  |
| stock_qty | integer |  |

## products_pending_push

| column | type | notes |
|---|---|---|
| id | bigint | key |
| url | text |  |
| name | text |  |
| cloudcart_id | bigint |  |
| ai_enriched_at | timestamp with time zone |  |
| cloudcart_pushed_at | timestamp with time zone |  |
| shop_description | text |  |
| proposed_description | text |  |
| approved_text | text |  |
| approved_at | timestamp with time zone |  |

## products_push_log

| column | type | notes |
|---|---|---|
| id | bigint | key |
| product_id | bigint | -> products.id |
| cloudcart_id | bigint | required |
| status | dry_run / pushed / reverted / failed / rejected | required |
| dry_run | boolean | required, default false |
| previous_text | text |  |
| pushed_text | text |  |
| http_status | integer |  |
| error_message | text |  |
| user_id | uuid |  |
| created_at | timestamp with time zone | required, default now() |

## profiles

| column | type | notes |
|---|---|---|
| user_id | uuid | key |
| display_name | text |  |
| role | text | required, default worker |
| active | boolean | required, default true |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## service_keys

| column | type | notes |
|---|---|---|
| service | text | key |
| cipher | text |  |
| last4 | text |  |
| extra | jsonb | required |
| updated_at | timestamp with time zone | required, default now() |
| updated_by | uuid |  |

## social_posts

| column | type | notes |
|---|---|---|
| id | bigint | key |
| channel | facebook / instagram / tiktok / youtube / viber | required |
| status | draft / scheduled / published / failed | required, default draft |
| caption | text |  |
| asset_url | text |  |
| product_id | bigint | -> products.id |
| studio_job | text |  |
| scheduled_at | timestamp with time zone |  |
| published_at | timestamp with time zone |  |
| platform_post_id | text |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |

## studio_jobs

| column | type | notes |
|---|---|---|
| id | text | key |
| product_id | bigint | -> products.id |
| product_name | text |  |
| status | queued / running / ready / failed / cancelled | required, default queued |
| beats | integer | required, default 6 |
| video_url | text |  |
| poster_url | text |  |
| duration_sec | numeric |  |
| storyboard | jsonb |  |
| error_message | text |  |
| created_by | uuid |  |
| created_at | timestamp with time zone | required, default now() |
| updated_at | timestamp with time zone | required, default now() |
| finished_at | timestamp with time zone |  |
| progress | jsonb |  |

## Functions (called with `sb.rpc(...)`)

| function | arguments |
|---|---|
| _blog_autodraft_fire | none |
| _blog_autonomous_fire | none |
| _blog_cover_heal_fire | none |
| _daily_cron_fire | none |
| _discount_sync_fire | none |
| _news_digest_fire | none |
| _social_sync_fire | none |
| activity_log | p_action: text, p_after?: text, p_before?: text, p_entity_id?: text, p_entity_label?: text, p_entity_type?: text, p_metadata?: jsonb, p_mode?: text, p_status?: text, p_summary?: text, p_url?: text |
| background_jobs_finish | p_error_message?: text, p_id: text, p_progress?: text, p_result?: jsonb, p_status: public.background_job_status |
| background_jobs_start | p_entity_id?: text, p_entity_type?: text, p_id: text, p_kind: text, p_label: text, p_payload?: jsonb |
| background_jobs_sweep_stale | none |
| cloudcart_webhook_log | p_cc_id: text, p_event: text, p_payload: jsonb, p_signature_ok: boolean |
| cloudcart_webhook_mark_processed | p_error: text, p_id: bigint |
| competitor_match_reject | p_product_id: bigint, p_reason: text, p_shop_id: text |
| competitor_offers_search | p_limit: integer, p_q: text, p_q2: text, p_since: timestamp with time zone, p_threshold: real |
| competitor_prices_record | p_rows: jsonb |
| competitor_products_raw_mark_matched | p_confidence: numeric, p_id: bigint, p_product_id: bigint |
| competitor_products_raw_upsert | p_rows: jsonb |
| credits_record_usage | p_action: text, p_actor_user_id?: uuid, p_credits: bigint, p_entity_id?: text, p_entity_label?: text, p_entity_type?: text, p_metadata?: jsonb, p_raw_eur?: numeric, p_raw_usd?: numeric |
| credits_topup | p_credits: bigint, p_note?: text |
| cron_run_log | p_duration_ms: integer, p_finished_at: timestamp with time zone, p_ok: boolean, p_started_at: timestamp with time zone, p_summary: jsonb |
| cron_run_update | p_duration_ms: integer, p_finished_at: timestamp with time zone, p_id: bigint, p_ok: boolean, p_summary: jsonb |
| news_digest_upsert | p_digest_date: date, p_items: jsonb, p_items_scanned: integer, p_lead_md: text, p_model: text, p_sources: jsonb |
| price_push_log_insert | p_cloudcart_id: bigint, p_dry_run: boolean, p_error_message: text, p_http_status: integer, p_lowest_competitor_eur: numeric, p_previous_price_eur: numeric, p_pushed_price_eur: numeric, p_status: public.push_status, p_variant_id: bigint |
| price_suggestion_dismiss | p_product_id: bigint, p_reason: text, p_shop_id: text |
| price_suggestion_restore | p_product_id: bigint, p_shop_id: text |
| products_cloudcart_discontinue | p_cc_id: bigint |
| products_cloudcart_upsert | p_rows: jsonb |
| products_discounts_record | p_rows: jsonb |
| products_mark_pushed | p_cloudcart_id: bigint |
| products_mark_reverted | p_cloudcart_id: bigint |
| products_push_log_insert | p_cloudcart_id: bigint, p_dry_run: boolean, p_error_message: text, p_http_status: integer, p_previous_text: text, p_pushed_text: text, p_status: public.push_status |
| products_save_ai_description | p_subheading?: text, p_text: text, p_url: text |
| products_set_stock | p_rows: jsonb |
| studio_jobs_finish | p_duration_sec: numeric, p_error_message: text, p_id: text, p_poster_url: text, p_status: public.studio_job_status, p_storyboard: jsonb, p_video_url: text |
| studio_jobs_progress | p_id: text, p_progress: jsonb |
| studio_jobs_start | p_beats: integer, p_id: text, p_product_name: text, p_product_url: text |
| studio_jobs_sweep_stale | none |
