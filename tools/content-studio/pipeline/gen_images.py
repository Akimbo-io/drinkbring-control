#!/usr/bin/env python3
"""Generate origin-story stills via kie.ai gpt4o-image.

Reads the API key from the KIE_API_KEY env var (see .env.example).
Edit SHOTS for your product/story. Image-to-image: pass a files_url to lock a
real product label on the reveal shot.
"""
import json, os, time, concurrent.futures, urllib.request, pathlib, sys

KIE = os.environ.get("KIE_API_KEY")
if not KIE:
    sys.exit("Set KIE_API_KEY (see tools/content-studio/.env.example)")

OUT = pathlib.Path(os.environ.get("STUDIO_OUT", "assets/yoichi"))
OUT.mkdir(parents=True, exist_ok=True)

STYLE = (" Cinematic documentary still, warm amber color grade, soft volumetric light, "
         "fine 35mm film grain, shallow depth of field, muted earthy tones, photoreal, "
         "period-accurate, vertical composition.")

# (label, prompt, files_url_or_None)  — files_url => image-to-image reference
SHOTS = [
  ("shot-01a", "Interior of a traditional Japanese sake brewery in the early 1900s, large wooden fermentation vats, faint steam, a thoughtful young Japanese man in a work kimono." + STYLE, None),
  ("shot-01",  "Dawn over a rugged northern coastline, mist off grey sea onto black volcanic rock, cold blue-grey light breaking to amber on the horizon, lone seabirds." + STYLE, None),
  # ... see assets/yoichi for the full set actually shipped; extend as needed.
]

def post(item):
    label, prompt, files = item
    payload = {"size": "2:3", "nVariants": 1, "prompt": prompt}
    if files:
        payload["filesUrl"] = [files]
    req = urllib.request.Request("https://api.kie.ai/api/v1/gpt4o-image/generate",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {KIE}", "Content-Type": "application/json"}, method="POST")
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
            req = urllib.request.Request(f"https://api.kie.ai/api/v1/gpt4o-image/record-info?taskId={tid}",
                headers={"Authorization": f"Bearer {KIE}"})
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.loads(r.read())
            flag = d.get("data", {}).get("successFlag")
            if flag == 1:
                urls = (d.get("data", {}).get("response", {}) or {}).get("resultUrls") or []
                return (label, urls[0] if urls else None, None)
            if flag in (2, 3):
                return (label, None, f"failed flag={flag}")
        except Exception:
            pass
        time.sleep(10)
    return (label, None, "timeout")

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"
def download(label_url):
    label, url = label_url
    if not url:
        return (label, None)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        (OUT / f"{label}.png").write_bytes(urllib.request.urlopen(req, timeout=60).read())
        return (label, "saved")
    except Exception as e:
        return (label, f"download-error: {e}")

if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        sub = list(ex.map(post, SHOTS))
    tids = [(l, t) for l, t, e in sub if t]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        res = list(ex.map(poll, tids))
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(download, [(l, u) for l, u, e in res if u]))
    print(f"{sum(1 for _,u,e in res if u)}/{len(SHOTS)} done -> {OUT}")
