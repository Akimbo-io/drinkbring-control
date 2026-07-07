#!/usr/bin/env python3
"""Run the full product-story-video pipeline end to end for one project.

    python run.py <project-dir>            # all stages
    python run.py <project-dir> --from 3   # resume at stage 3 (build_video)

Stages are idempotent: stills, animated clips and VO already on disk are reused,
so resuming is safe and never re-spends generation credits. Stage 1b (animate)
self-skips when `animation.enabled` is false.
"""
import subprocess
import sys
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
STAGES = [
    ("Stage 1   images  ", "gen_images.py"),
    ("Stage 1b  animate ", "animate_images.py"),
    ("Stage 2   audio   ", "gen_audio.py"),
    ("Stage 3   assemble", "build_video.py"),
    ("Stage 4   captions", "build_captions.py"),
]


def main():
    if len(sys.argv) < 2:
        sys.exit("usage: run.py <project-dir> [--from N]")
    project = sys.argv[1]
    start = 1
    if "--from" in sys.argv:
        start = int(sys.argv[sys.argv.index("--from") + 1])

    for n, (title, script) in enumerate(STAGES, 1):
        if n < start:
            continue
        print("\n=== %s (%s) ===" % (title.strip(), script))
        rc = subprocess.run([sys.executable, str(HERE / script), project]).returncode
        if rc != 0:
            sys.exit("%s failed (exit %d). Fix and resume with --from %d" % (script, rc, n))
    print("\nAll stages complete.")


if __name__ == "__main__":
    main()
