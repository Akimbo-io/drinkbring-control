# Product Story Kit

A self-contained asset for building narrated 9:16 product origin-story videos -
the generalized version of the pipeline that made the DrinkBring / Nikka
Taketsuru film. Additive to `tools/content-studio`; it does not change the
dashboard's `generate.py` engine.

Start here:

- **`APPROACH.md`** - the method (storyline, creatives, animation, assembly).
  Read this first; it is the craft, not just the commands.
- **`SKILL.md`** - the mechanical reference (stages, flags, the `project.json`
  shape). Drop this whole folder into `~/.claude/skills/` to use it as a Claude
  Code skill.
- **`examples/yoichi-taketsuru/project.json`** - the real worked creative. Copy
  it and change one thing at a time.
- **`project.schema.json`** - every field documented.

## Quick start

```bash
cd tools/content-studio/product-story-kit
cp .env.example .env          # fill KIE_API_KEY + ELEVENLABS_API_KEY (get from Valentin)
mkdir -p ../../../runs/my-video
cp examples/yoichi-taketsuru/project.json ../../../runs/my-video/project.json
# edit the project.json (storyline, shots, voice), then:
python scripts/run.py ../../../runs/my-video
```

Output: `<name>-final.mp4` and `<name>-captioned.mp4` in the project folder.

## Notes

- Needs `ffmpeg`/`ffprobe` and Python 3 (standard library only).
- Stages 1, 1b (animation) and 2 call paid APIs; 3-4 are free local ffmpeg.
  Stages skip work already on disk, so re-runs never re-spend credits.
- Keys are read from env / `.env` / `~/anchor-suite-handoff.env`. Never commit them.
