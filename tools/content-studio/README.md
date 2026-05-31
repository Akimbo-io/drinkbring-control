# Content Studio — video pipeline

Turns a product into a narrated, captioned 9:16 origin-story video. This is the
engine behind the dashboard's **Видео студио** ("Generate video") screen.

## What it produces
A ~50-90s vertical (1080x1920) MP4: consistent cinematic stills with Ken Burns
motion, a calm native-Bulgarian male voiceover, a subtle copyright-free music
bed, and burned-in Bulgarian captions (Lora serif, soft glow).

## Stack (all cheap / copyright-free)
- **Images:** kie.ai `gpt4o-image` (cents per image). Consistency via a shared
  style suffix; image-to-image off the real bottle for a faithful label on the
  reveal shot.
- **Voice + music:** ElevenLabs TTS (voice "Бял Бор") + ElevenLabs music API.
- **Assembly:** ffmpeg only — Ken Burns (`zoompan`), crossfades (`xfade`),
  audio mixing, and caption burn-in (ASS `\blur` glow). No paid video model.

## Run it (live, per product)
`pipeline/generate.py` is the single parameterised driver the dashboard calls.
Given a product it writes the storyboard (Claude), generates the stills (kie.ai),
records the VO (ElevenLabs), and assembles + captions the video with ffmpeg.

```bash
cd tools/content-studio
cp .env.example .env          # fill KIE_API_KEY, ELEVENLABS_API_KEY, ANTHROPIC_API_KEY
python3 pipeline/generate.py --sku <sku> --job demo --beats 6      # or:
python3 pipeline/generate.py --product-file product.json --job demo
```
It emits one JSON progress object per line on stdout; the final line is
`{"event":"done","video":"/studio/jobs/<job>/final.mp4", ...}`. The finished MP4
(+ poster) is written to `public/studio/jobs/<job>/` so the dashboard serves it.

The dashboard wires this up at `POST /api/studio/generate` (NDJSON stream) and
the **Видео студио** screen (`src/components/studio/video-studio.tsx`).

Requires on the host: `python3`, `ffmpeg`/`ffprobe`, and the fonts in `fonts/`.

## Plan limits (current ElevenLabs account is free tier)
- **Voice:** free plan allows only ElevenLabs *premade* voices, so the default is
  `JBFqnCBsd6RMkjVDRZzb` (George, warm storyteller) speaking Bulgarian via
  `eleven_multilingual_v2`. It has a slight English accent. For a **native
  Bulgarian voice** (e.g. Georgi `31jwlwrRwpOA5yGuVAby`) upgrade to a paid plan,
  then set `ELEVEN_VOICE_ID` in `.env`.
- **Music:** the ElevenLabs Music API is paid-only, so we reuse a bundled
  copyright-free bed (`assets/music/bed-cinematic.mp3`, set via `MUSIC_BED`).

## Files
- `pipeline/generate.py` — the live driver (storyboard → images → voice → assemble
  → captions), with JSON-line progress and per-job output dirs.
- `pipeline/gen_storyboard.py` — Claude storyboard generator (importable + CLI).
- `pipeline/{gen_images,gen_audio,build_final,build_captions}.py` — the ORIGINAL
  hard-coded Yoichi scripts kept for reference; superseded by `generate.py`.
- `storyboards/` — the worked example scripts (Yoichi / Nikka Taketsuru).
- `assets/music/bed-cinematic.mp3` — the reusable music bed.
- `assets/yoichi/` — the original first creative (stills, VO, music, MP4).
- `assets/jobs/` — per-job working files (gitignored, regenerable).
- `fonts/` — Lora (caption font) + Cormorant + Playfair alternates.

## Notes for productionising
- Move generated media to object storage (S3 / Supabase Storage) instead of
  `public/studio/jobs/`; clean up per-job working dirs after publish.
- The web app shells out to `python3` + `ffmpeg`, and the generate route spawns a
  long-running process — deploy on a host that allows that (a Node server / VM /
  container), **not** Vercel serverless functions.
- Add a job queue / concurrency cap and an endpoint rate limit if more than one
  operator will generate at once (each job fans out ~6 kie.ai image calls).
