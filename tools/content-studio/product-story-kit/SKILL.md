---
name: product-story-video
description: >
  Turn a single product into a narrated, captioned 9:16 origin-story video
  (the DrinkBring "Generate video per product" pipeline). Generates cinematic
  stills (kie.ai gpt4o-image), optionally animates them into motion clips
  (kie.ai Veo image-to-video), records a calm native-language voiceover plus a
  copyright-free music bed (ElevenLabs), then assembles with crossfades and
  burned serif captions via ffmpeg. Use when asked to "make a product story
  video", "origin story video", "founder-story video", "narrated product reel",
  or to turn a product page into a vertical brand film.
---

# Product Story Video

A pipeline that turns one product into a ~60-90s vertical (9:16) narrated
origin-story film. First built for DrinkBring (Nikka Taketsuru / Yoichi whisky,
true Masataka Taketsuru founder story, Bulgarian voiceover); this kit is the
generalized, reusable version.

Everything for one video lives in a single **project folder** with a
`project.json`. All generated assets (stills, animated clips, voiceover, music,
final cut) are written next to it, so each video is self-contained.

Read `APPROACH.md` for the method (how to build the storyline, generate the
creatives, animate, and assemble). This file is the mechanical reference.

## Stages

| Stage | Script | Produces | Service |
|-------|--------|----------|---------|
| 1  | `scripts/gen_images.py`     | one still per shot (`<id>.png`) + `manifest.json` of public URLs | kie.ai gpt4o-image |
| 1b | `scripts/animate_images.py` | optional `<id>-anim.mp4` motion clips | kie.ai Veo (image-to-video) |
| 2  | `scripts/gen_audio.py`      | one VO clip per beat + `music.mp3` | ElevenLabs |
| 3  | `scripts/build_video.py`    | `<name>-final.mp4` (animated clips or Ken Burns + mix) | ffmpeg (local) |
| 4  | `scripts/build_captions.py` | `<name>-captioned.mp4` (burned captions) | ffmpeg (local) |

Run one stage with the project folder as its only argument, or all of them:

```bash
python scripts/run.py path/to/project          # all stages
python scripts/run.py path/to/project --from 3 # resume at assemble (no re-gen)
```

Stages 1, 1b and 2 are **idempotent**: any still, animated clip or VO already on
disk is skipped, so re-running never re-spends generation credits. Stages 3-4 are
free local ffmpeg and safe to iterate.

## Animation (stage 1b)

Set `animation.enabled: true` in `project.json` to animate stills into motion
clips with kie.ai Veo, instead of relying on Ken Burns. Notes:

- kie.ai image-to-video needs a **public image URL**, not a local file. Stage 1
  saves each still's URL to `manifest.json`; stage 1b reuses it. Those URLs are
  time-limited, so animate soon after generating, or set `animate_image_url` on
  a shot for an externally hosted still.
- `animation.animate` lists which shots to animate (omit = all with a prompt).
  Animating a few key shots and leaving the rest on Ken Burns is a good,
  cost-aware default. Veo clips are the most expensive calls in the pipeline.
- `build_video.py` automatically uses `<id>-anim.mp4` when present, otherwise the
  still, so you can mix animated and still shots in one video.

## Quality bar (baked in from prior feedback)

- **Never spend generation credits without explicit per-call approval.** Stages
  1, 1b and 2 call paid APIs (1b is the priciest). Confirm before running them;
  stages 3-4 are free.
- Script must be **specific, not generic**: name the real people, places and
  details of the product's story. Generic narration kills it.
- Calm storyteller voice, premium serif captions with a soft back-glow.
- Product reveal must keep the label and wordmark sharp - use `ref_image_url`
  image-to-image on the closing shot, never a re-imagined bottle.
- No translated product labels; keep brand names intact in the caption.

## Keys

No secrets live in this repo. Scripts read `KIE_API_KEY` and `ELEVENLABS_API_KEY`
from the environment, falling back to `~/anchor-suite-handoff.env` or a local
`.env` (see `.env.example`). Get the values from Valentin directly; do not commit
them.

## Requirements

- `ffmpeg` and `ffprobe` on PATH.
- Python 3 (standard library only; no pip installs needed).
- Caption fonts ship in `fonts/` (Lora, Cormorant, PlayfairDisplay - all OFL).
