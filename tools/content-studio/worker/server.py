#!/usr/bin/env python3
"""DrinkBring Content Studio render worker.

The video pipeline (tools/content-studio/pipeline/generate.py) needs Python +
ffmpeg + a few hundred MB of assets, so it can't run in a Vercel serverless
function. This tiny service wraps it: the dashboard POSTs a render job here, we
run the exact same pipeline in the background, upload the finished mp4/poster to
Supabase Storage, report progress into studio_jobs, and call the dashboard back
when it's done. The browser polls /api/studio/status the whole time, so the UX
matches the local streaming version.

Endpoints:
  GET  /health           -> readiness probe (also verifies ffmpeg is present)
  POST /render           -> { jobId, product, beats, style }  (Bearer secret)
                            starts the render, returns 202 immediately

Env (see .env.example):
  STUDIO_WORKER_SECRET        shared secret; the dashboard sends it as Bearer
  APP_URL                     dashboard base url, for the completion callback
  SUPABASE_URL                project url
  SUPABASE_SERVICE_ROLE_KEY   service key (storage upload + progress RPC)
  KIE_API_KEY / ELEVENLABS_API_KEY / ANTHROPIC_API_KEY   pipeline provider keys
  RENDER_CONCURRENCY          max simultaneous renders (default 2)
"""
import hmac
import json
import os
import pathlib
import re
import subprocess
import tempfile
import threading
import time

import requests
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

WORKER_DIR = pathlib.Path(__file__).resolve().parent
CS_DIR = WORKER_DIR.parent                    # tools/content-studio
SCRIPT = CS_DIR / "pipeline" / "generate.py"
REPO = CS_DIR.parent.parent                    # container app root (holds public/)

SECRET = os.environ.get("STUDIO_WORKER_SECRET", "")
APP_URL = os.environ.get("APP_URL", "").rstrip("/")
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
KIE_KEY = os.environ.get("KIE_API_KEY", "")
STORAGE_BUCKET = "studio"
CONCURRENCY = max(1, int(os.environ.get("RENDER_CONCURRENCY", "2")))

_sem = threading.BoundedSemaphore(CONCURRENCY)
app = FastAPI(title="DrinkBring Studio Render Worker")


def _job_slug(job_id: str) -> str:
    """Match generate.py's own slugification so we read back the right output dir."""
    return re.sub(r"[^a-zA-Z0-9_-]", "-", job_id)[:64]


def _authed(authorization: str | None) -> bool:
    if not SECRET:
        return False
    prefix = "Bearer "
    token = authorization[len(prefix):] if authorization and authorization.startswith(prefix) else ""
    return hmac.compare_digest(token, SECRET)


# ── Supabase side-effects (best-effort; a failure never aborts the render) ──────
def _report_progress(job_id: str, progress: dict) -> None:
    if not (SUPABASE_URL and SERVICE_KEY):
        return
    try:
        requests.post(
            f"{SUPABASE_URL}/rest/v1/rpc/studio_jobs_progress",
            headers={
                "apikey": SERVICE_KEY,
                "Authorization": f"Bearer {SERVICE_KEY}",
                "Content-Type": "application/json",
            },
            json={"p_id": job_id, "p_progress": progress},
            timeout=15,
        )
    except Exception as e:  # noqa: BLE001 - progress is cosmetic, never fatal
        print(f"[{job_id}] progress report failed: {e}", flush=True)


def _upload(job_id: str, local: pathlib.Path, name: str, content_type: str) -> str | None:
    """Upload one artifact to the public `studio` bucket, return its public URL."""
    if not (SUPABASE_URL and SERVICE_KEY) or not local.exists():
        return None
    key = f"jobs/{job_id}/{name}"
    try:
        r = requests.post(
            f"{SUPABASE_URL}/storage/v1/object/{STORAGE_BUCKET}/{key}",
            headers={
                # `apikey` is REQUIRED alongside Authorization for the new-format
                # sb_secret_... service key: without it Storage tries to decode the
                # bearer as a JWT and 403s with "Invalid Compact JWS". (The progress
                # RPC always worked because it sends both headers.)
                "apikey": SERVICE_KEY,
                "Authorization": f"Bearer {SERVICE_KEY}",
                "Content-Type": content_type,
                "x-upsert": "true",
            },
            data=local.read_bytes(),
            timeout=180,
        )
        if r.status_code not in (200, 201):
            print(f"[{job_id}] upload {name} failed: {r.status_code} {r.text[:200]}", flush=True)
            return None
        return f"{SUPABASE_URL}/storage/v1/object/public/{STORAGE_BUCKET}/{key}"
    except Exception as e:  # noqa: BLE001
        print(f"[{job_id}] upload {name} error: {e}", flush=True)
        return None


def _callback(payload: dict) -> None:
    """Tell the dashboard the job finished (it does finishStudioJob + metering)."""
    if not APP_URL:
        print(f"[{payload.get('jobId')}] no APP_URL; skipping completion callback", flush=True)
        return
    try:
        requests.post(
            f"{APP_URL}/api/studio/complete",
            headers={"Authorization": f"Bearer {SECRET}", "Content-Type": "application/json"},
            json=payload,
            timeout=30,
        )
    except Exception as e:  # noqa: BLE001
        print(f"[{payload.get('jobId')}] completion callback failed: {e}", flush=True)


# ── the render itself ───────────────────────────────────────────────────────────
def _run_job(job_id: str, product: dict, beats: int, seconds: int, style: str) -> None:
    with _sem:
        slug = _job_slug(job_id)
        out_dir = REPO / "public" / "studio" / "jobs" / slug
        done_evt: dict | None = None
        error_msg: str | None = None
        stderr_tail = ""
        tmp = tempfile.mkdtemp(prefix="studio-")
        product_file = pathlib.Path(tmp) / "product.json"
        product_file.write_text(json.dumps(product), encoding="utf-8")

        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            proc = subprocess.Popen(
                [
                    "python", str(SCRIPT),
                    "--product-file", str(product_file),
                    "--job", job_id,
                    "--beats", str(beats),
                    "--seconds", str(seconds),
                    "--style", style,
                ],
                cwd=str(CS_DIR),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
            )
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = raw.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                kind = ev.get("event")
                if kind in ("step", "progress"):
                    _report_progress(job_id, ev)
                elif kind == "done":
                    done_evt = ev
                elif kind == "error":
                    error_msg = ev.get("message")
            proc.wait()
            if proc.stderr is not None:
                stderr_tail = (proc.stderr.read() or "")[-600:]

            if done_evt is None:
                raise RuntimeError(error_msg or f"pipeline exited {proc.returncode}: {stderr_tail}")

            video_url = _upload(slug, out_dir / "final.mp4", "final.mp4", "video/mp4")
            poster_url = _upload(slug, out_dir / "poster.jpg", "poster.jpg", "image/jpeg")
            _callback({
                "jobId": job_id,
                "ok": True,
                "videoUrl": video_url,
                "posterUrl": poster_url,
                "duration": done_evt.get("duration"),
                "images": done_evt.get("images"),
            })
            print(f"[{job_id}] done -> {video_url}", flush=True)
        except Exception as e:  # noqa: BLE001 - any failure must resolve the job
            msg = (error_msg or str(e))[:500]
            # Always surface the pipeline's stderr on failure — otherwise a
            # summary like "8 image(s) failed to generate" hides the real cause.
            print(f"[{job_id}] FAILED: {msg}", flush=True)
            if stderr_tail:
                print(f"[{job_id}] pipeline stderr tail:\n{stderr_tail}", flush=True)
            _callback({"jobId": job_id, "ok": False, "error": msg})


@app.get("/health")
def health() -> JSONResponse:
    ffmpeg = subprocess.run(["ffmpeg", "-version"], capture_output=True).returncode == 0
    ready = bool(SECRET and SUPABASE_URL and SERVICE_KEY and SCRIPT.exists() and ffmpeg)
    return JSONResponse(
        {"ok": ready, "ffmpeg": ffmpeg, "script": SCRIPT.exists(), "concurrency": CONCURRENCY},
        status_code=200 if ready else 503,
    )


@app.get("/diag")
def diag(authorization: str | None = Header(default=None),
         gen: str | None = None) -> JSONResponse:
    """Connectivity probe FROM INSIDE the container. The balance/reachability
    checks are reads (no charge). With ?gen=1 it runs ONE real gpt-image-2
    roundtrip (submit -> poll -> download) reporting every stage's raw response,
    so a silent "N images failed" gets a concrete cause. Bearer-gated."""
    if not _authed(authorization):
        raise HTTPException(status_code=401, detail="bad worker secret")
    out: dict = {"kie_key_len": len(KIE_KEY), "app_url": APP_URL}
    for name, url, headers in (
        ("kie_balance", "https://api.kie.ai/api/v1/chat/credit",
         {"Authorization": f"Bearer {KIE_KEY}"}),
        ("anthropic", "https://api.anthropic.com/v1/models", {}),
    ):
        try:
            r = requests.get(url, headers=headers, timeout=25)
            out[name] = {"status": r.status_code, "body": r.text[:180]}
        except Exception as e:  # noqa: BLE001
            out[name] = {"error": repr(e)[:180]}

    if gen:
        kh = {"Authorization": f"Bearer {KIE_KEY}", "Content-Type": "application/json"}
        img: dict = {}
        payload = {"model": "gpt-image-2-text-to-image", "input": {
            "prompt": ("A dark cinematic product still of a premium glass bottle on wet "
                       "slate, moody rim light, shallow depth of field, photoreal, no text"),
            "aspect_ratio": "9:16", "resolution": "2K"}}
        tid = ""
        try:
            r = requests.post("https://api.kie.ai/api/v1/jobs/createTask",
                              json=payload, headers=kh, timeout=40)
            img["submit"] = {"status": r.status_code, "body": r.text[:400]}
            tid = ((r.json() or {}).get("data") or {}).get("taskId", "")
        except Exception as e:  # noqa: BLE001
            img["submit"] = {"error": repr(e)[:200]}
        img["taskId"] = tid
        states, final = [], None
        for _ in range(24):  # ~2 min max
            if not tid:
                break
            try:
                pr = requests.get(
                    f"https://api.kie.ai/api/v1/jobs/recordInfo?taskId={tid}",
                    headers={"Authorization": f"Bearer {KIE_KEY}"}, timeout=40)
                d = (pr.json() or {}).get("data") or {}
                st = d.get("state")
                states.append(st)
                if st == "success":
                    rj = d.get("resultJson")
                    if isinstance(rj, str):
                        rj = json.loads(rj or "{}")
                    urls = (rj or {}).get("resultUrls") or []
                    final = urls[0] if urls else None
                    img["success_data"] = str(d)[:300]
                    break
                if st == "fail":
                    img["fail_data"] = str(d)[:500]
                    break
            except Exception as e:  # noqa: BLE001
                states.append(f"err:{repr(e)[:80]}")
            time.sleep(5)
        img["states"] = states
        img["final_url"] = final
        if final:
            try:
                dr = requests.get(final, timeout=60,
                                  headers={"User-Agent": "Mozilla/5.0"})
                img["download"] = {"status": dr.status_code, "bytes": len(dr.content)}
            except Exception as e:  # noqa: BLE001
                img["download"] = {"error": repr(e)[:200]}
        out["image_test"] = img
    return JSONResponse(out)


@app.post("/render")
async def render(request: Request, authorization: str | None = Header(default=None)) -> JSONResponse:
    if not _authed(authorization):
        raise HTTPException(status_code=401, detail="bad worker secret")
    body = await request.json()
    job_id = body.get("jobId")
    product = body.get("product")
    if not job_id or not isinstance(product, dict):
        raise HTTPException(status_code=400, detail="jobId and product are required")
    beats = int(body.get("beats") or 6)
    seconds = int(body.get("seconds") or 60)
    style = str(body.get("style") or "story")
    threading.Thread(target=_run_job, args=(job_id, product, beats, seconds, style), daemon=True).start()
    return JSONResponse({"ok": True, "jobId": job_id, "status": "accepted"}, status_code=202)
