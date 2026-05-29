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

## Run it
```bash
cd tools/content-studio
cp .env.example .env          # fill in KIE_API_KEY + ELEVENLABS_API_KEY
export $(grep -v '^#' .env | xargs)

python3 pipeline/gen_images.py    # stills  -> assets/<job>/shot-*.png
python3 pipeline/gen_audio.py     # VO+music-> assets/<job>/vo-*.mp3, music.mp3
python3 pipeline/build_final.py   # Ken Burns + concat + mix -> <job>-final.mp4
python3 pipeline/build_captions.py# burn captions            -> <job>-captioned.mp4
```
Requires: `python3`, `ffmpeg`, and the fonts in `fonts/`.

## Files
- `pipeline/` — the four steps. `build_final.py` maps each narration beat to one
  or more stills (so no shot sits on screen too long) and times the VO to it.
- `storyboards/` — the worked example scripts (Yoichi / Nikka Taketsuru).
- `assets/yoichi/` — the fully generated first creative (stills, VO, music, final
  + captioned MP4). The shipped demo (`yoichi-captioned.mp4`) is also copied to
  `public/studio/` so the dashboard can serve it.
- `fonts/` — Lora (shipped caption font) + Cormorant + Playfair alternates.

## Notes for productionising
- Move generated assets to object storage (S3/Supabase) instead of the repo.
- Parameterise the scripts by product (name, story beats, bottle image URL) so
  the dashboard button can call them as a job. Today they're hard-coded to the
  Yoichi/Taketsuru example.
