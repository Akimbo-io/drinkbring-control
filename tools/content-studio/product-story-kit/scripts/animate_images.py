#!/usr/bin/env python3
"""Stage 1b (optional) - animate stills into motion clips via kie.ai Veo 3.1.

Turns a flat still into a live shot (subtle parallax / camera move) with image-to-
video, so the final cut moves on its own instead of relying only on Ken Burns.
Writes `<id>-anim.mp4` per animated shot; build_video.py uses that clip in place of
the Ken Burns still automatically.

kie.ai Veo image-to-video needs a PUBLIC image URL (not a local file). Stage 1
saved each still's result URL to manifest.json; this stage reuses it. For an
externally supplied still, set `animate_image_url` on its shot, or it is skipped.

Controlled by the `animation` block in project.json:
    "animation": {
      "enabled": true,
      "model": "veo3_fast",          # veo3, veo3_fast, veo3_lite
      "resolution": "1080p",          # 720p | 1080p | 4k
      "duration": 4,                  # 4 | 6 | 8 seconds
      "default_motion": "Subtle cinematic camera move...",
      "animate": ["shot-02", "shot-05"]   # omit to animate every shot with a prompt
    }
Per-shot overrides: shot.motion (prompt) and shot.animate_image_url.

Idempotent: a shot whose `<id>-anim.mp4` already exists is SKIPPED, so re-running
never re-spends video credits (these are the most expensive calls in the pipeline).
"""
import json
import sys
import time
import urllib.request

from lib import load_project, get_key

proj, D = load_project(sys.argv)
anim = proj.get("animation", {})
if not anim.get("enabled"):
    print("animation.enabled is false; skipping (final cut uses Ken Burns stills).")
    sys.exit(0)

KIE = get_key("KIE_API_KEY")
KIE_BASE = "https://api.kie.ai/api/v1/veo"
MODEL = anim.get("model", "veo3_fast")
RES = anim.get("resolution", "1080p")
DUR = anim.get("duration", 4)
if DUR not in (4, 6, 8):
    DUR = min((4, 6, 8), key=lambda d: abs(d - DUR))
DEFAULT_MOTION = anim.get("default_motion",
    "Subtle cinematic camera move with gentle parallax; the scene comes alive "
    "naturally. Do not add new objects, people, or any text.")

shots = {s["id"]: s for s in proj.get("image", {}).get("shots", [])}
which = anim.get("animate") or [s["id"] for s in proj.get("image", {}).get("shots", []) if s.get("prompt")]

MANIFEST = D / "manifest.json"
manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}


def post(image_url, prompt):
    body = {
        "prompt": prompt,
        "model": MODEL,
        "aspect_ratio": "9:16",
        "resolution": RES,
        "duration": DUR,
        "imageUrls": [image_url],
        "generationType": "REFERENCE_2_VIDEO",
    }
    req = urllib.request.Request(
        "%s/generate" % KIE_BASE,
        data=json.dumps(body).encode(),
        headers={"Authorization": "Bearer %s" % KIE, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.loads(r.read())
    if d.get("code") not in (200, None):
        raise RuntimeError("kie.ai generate error: %s (%s)" % (d.get("msg"), d.get("code")))
    tid = (d.get("data") or {}).get("taskId", "")
    if not tid:
        raise RuntimeError("no taskId: %s" % d)
    return tid


def poll(tid):
    for _ in range(90):  # up to ~15 min
        try:
            req = urllib.request.Request(
                "%s/record-info?taskId=%s" % (KIE_BASE, tid),
                headers={"Authorization": "Bearer %s" % KIE},
            )
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.loads(r.read())
        except Exception:
            time.sleep(10); continue
        data = d.get("data") or {}
        flag = data.get("successFlag")
        if flag == 1:
            resp = data.get("response") or {}
            urls = resp.get("fullResultUrls") or resp.get("resultUrls") or resp.get("originUrls") or []
            if urls:
                return urls[0]
            raise RuntimeError("success but no video URL")
        if flag in (2, 3):
            raise RuntimeError("video failed (successFlag=%s): %s" % (flag, data.get("errorMessage") or ""))
        time.sleep(10)
    raise TimeoutError("kie.ai video timed out")


print("Animating %d shot(s) with kie.ai Veo (%s, %ds, %s)..." % (len(which), MODEL, DUR, RES))
failed = []
for sid in which:
    out = D / ("%s-anim.mp4" % sid)
    if out.exists():
        print("  %s: anim exists, skipping (no credits spent)" % sid)
        continue
    shot = shots.get(sid, {})
    image_url = shot.get("animate_image_url") or manifest.get(sid)
    if not image_url:
        print("  %s: no public image URL (re-run gen_images, or set animate_image_url); skipping" % sid)
        failed.append(sid); continue
    prompt = shot.get("motion", DEFAULT_MOTION)
    try:
        tid = post(image_url, prompt)
        print("  %s: taskId=%s, polling..." % (sid, tid[:12]))
        url = poll(tid)
        urllib.request.urlretrieve(url, out)
        print("  %s: saved %s" % (sid, out.name))
    except Exception as e:
        print("  %s: FAIL %s" % (sid, e))
        failed.append(sid)

if failed:
    sys.exit("Animation incomplete for: %s (re-run to retry only those)." % ", ".join(failed))
print("Done. Animated clips ready; build_video.py will prefer them over Ken Burns.")
