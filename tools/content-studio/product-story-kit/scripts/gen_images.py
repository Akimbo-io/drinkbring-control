#!/usr/bin/env python3
"""Stage 1 - generate every shot still via kie.ai gpt4o-image.

Reads `image.shots` from project.json. Each shot is generated at the configured
aspect, sharing one style suffix so the set stays visually consistent. A shot may
carry `ref_image_url` for image-to-image (used for the faithful product reveal so
the real label/wordmark stays sharp).

Each generated still's PUBLIC result URL is recorded in `manifest.json`. Stage 1b
(animate_images.py) reuses those URLs, because kie.ai image-to-video needs a
public URL, not a local file.

Idempotent: a shot whose `<id>.png` already exists is SKIPPED, so re-running never
re-spends generation credits. Shots with no `prompt` (externally supplied stills,
e.g. a Higgsfield look-anchor frame) are expected to already exist on disk.
"""
import concurrent.futures
import json
import sys
import time
import urllib.request

from lib import load_project, get_key

proj, D = load_project(sys.argv)
KIE = get_key("KIE_API_KEY")

img = proj.get("image", {})
SUFFIX = img.get("style_suffix", "")
SIZE = img.get("size", "2:3")
SHOTS = img.get("shots", [])
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"

MANIFEST = D / "manifest.json"
manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}


def post(shot):
    label = shot["id"]
    payload = {"size": SIZE, "nVariants": 1, "prompt": shot["prompt"] + SUFFIX}
    if shot.get("ref_image_url"):
        payload["filesUrl"] = [shot["ref_image_url"]]
    req = urllib.request.Request(
        "https://api.kie.ai/api/v1/gpt4o-image/generate",
        data=json.dumps(payload).encode(),
        headers={"Authorization": "Bearer %s" % KIE, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return (label, json.loads(r.read()).get("data", {}).get("taskId", ""), None)
    except Exception as e:
        return (label, "", str(e))


def poll(label_tid):
    label, tid = label_tid
    if not tid:
        return (label, None, "no taskId")
    for _ in range(90):
        try:
            req = urllib.request.Request(
                "https://api.kie.ai/api/v1/gpt4o-image/record-info?taskId=%s" % tid,
                headers={"Authorization": "Bearer %s" % KIE},
            )
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.loads(r.read())
            flag = d.get("data", {}).get("successFlag")
            if flag == 1:
                ri = d.get("data", {}).get("response", {}) or {}
                urls = ri.get("resultUrls") or ri.get("result_urls") or []
                return (label, urls[0] if urls else None, None)
            if flag in (2, 3):
                return (label, None, "failed flag=%s" % flag)
        except Exception:
            pass
        time.sleep(10)
    return (label, None, "timeout")


def download(label_url):
    label, url = label_url
    if not url:
        return (label, None)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        (D / ("%s.png" % label)).write_bytes(urllib.request.urlopen(req, timeout=60).read())
        return (label, "saved")
    except Exception as e:
        return (label, "download-error: %s" % e)


todo = []
for shot in SHOTS:
    if not shot.get("prompt"):
        continue  # externally supplied still
    if (D / ("%s.png" % shot["id"])).exists():
        print("  %s: already exists, skipping (no credits spent)" % shot["id"])
        continue
    todo.append(shot)

if not todo:
    print("All shots already present. Nothing to generate.")
    sys.exit(0)

print("Submitting %d prompts to kie.ai..." % len(todo))
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
    submitted = list(ex.map(post, todo))
for label, tid, err in submitted:
    print("  %s: %s" % (label, "ok" if tid else "ERR " + str(err)))

tids = [(l, t) for l, t, e in submitted if t]
print("Polling %d tasks..." % len(tids))
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
    results = list(ex.map(poll, tids))

# record public URLs for the animation stage before they are needed
for label, url, err in results:
    if url:
        manifest[label] = url
MANIFEST.write_text(json.dumps(manifest, indent=2))

print("Downloading...")
url_pairs = [(l, u) for l, u, e in results if u]
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
    dls = list(ex.map(download, url_pairs))
for label, status in dls:
    print("  %s: %s" % (label, status))

ok = sum(1 for _, s in dls if s == "saved")
print("\nDone. %d/%d generated. URLs saved to manifest.json" % (ok, len(todo)))
if ok < len(todo):
    sys.exit("Some shots failed - re-run to retry only the missing ones.")
