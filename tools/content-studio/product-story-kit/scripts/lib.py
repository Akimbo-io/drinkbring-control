#!/usr/bin/env python3
"""Shared helpers for the product-story-video pipeline.

Every stage script takes ONE argument: the path to a project folder (or directly
to its project.json). All generated assets live inside that folder, so each
video is a self-contained directory.
"""
import json
import os
import pathlib
import re
import subprocess
import sys

SKILL_DIR = pathlib.Path(__file__).resolve().parent.parent


def load_project(argv):
    """Resolve (project_dict, project_dir) from argv[1]."""
    if len(argv) < 2:
        sys.exit("usage: %s <project-dir | project.json>" % pathlib.Path(argv[0]).name)
    p = pathlib.Path(argv[1]).expanduser().resolve()
    if p.is_dir():
        p = p / "project.json"
    if not p.exists():
        sys.exit("project.json not found: %s" % p)
    return json.loads(p.read_text()), p.parent


def get_key(name, fallback_files=("~/anchor-suite-handoff.env", "./.env")):
    """Read an API key from the environment, falling back to dotenv-style files.

    No secrets are ever stored in this repo. On Valentin's machine the keys
    already live in ~/anchor-suite-handoff.env, so the pipeline runs with no
    extra setup; on any other machine, export the var or drop a .env next to it.
    """
    v = os.environ.get(name)
    if v:
        return v.strip()
    for f in fallback_files:
        fp = pathlib.Path(f).expanduser()
        if fp.exists():
            m = re.search(r'^%s=(.+)$' % re.escape(name), fp.read_text(), re.M)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    sys.exit(
        "Missing %s. Export it, or add `%s=...` to ~/anchor-suite-handoff.env or ./.env"
        % (name, name)
    )


def fonts_dir(project_dir):
    """Prefer a per-project fonts/ folder, else the skill's bundled fonts/."""
    local = project_dir / "fonts"
    return local if local.exists() else (SKILL_DIR / "fonts")


def probe(path):
    """Duration in seconds via ffprobe."""
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nk=1:nw=1", str(path)]
    ).strip()
    return float(out)
