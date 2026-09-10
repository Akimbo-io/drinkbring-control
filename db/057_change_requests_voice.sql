-- DrinkBring Control: voice notes on change requests and their replies.
--
-- A request or a reply can carry a recorded voice note (webm/mp4 audio in the
-- studio bucket) next to the text; when a Gemini key is configured the server
-- writes a Bulgarian transcript so the thread stays readable without
-- listening. Idempotent: safe to re-run.

alter table public.change_requests
  add column if not exists voice_url text,
  add column if not exists voice_transcript text;

alter table public.change_request_comments
  add column if not exists voice_url text,
  add column if not exists voice_transcript text;
