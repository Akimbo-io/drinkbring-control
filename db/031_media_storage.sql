-- DrinkBring Control: durable storage for AI-generated images (blog heroes +
-- social creatives).
--
-- Problem: kie.ai (gpt4o-image) returns a result URL that is NOT permanent.
-- We persisted that raw URL on blog_posts.cover_image_url and
-- social_posts.asset_url and baked it into the rendered article HTML + JSON-LD.
-- Once kie.ai expires the URL, a published article/post shows a broken image.
--
-- Fix: after generation, download the image and re-upload it to this public
-- bucket, then persist the Storage URL instead. Same posture as the `studio`
-- bucket (db/028): public read via the object URL, writes only via the
-- service-role key (server-only), so no storage.objects policy is needed.

insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;
