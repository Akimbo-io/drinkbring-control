# Studio render worker

The AI video pipeline (`tools/content-studio/pipeline/generate.py`) needs Python
+ ffmpeg and takes minutes per clip, so it can't run in a Vercel function. This
small FastAPI service runs it on a container host (Railway) and the dashboard
talks to it over HTTP.

```
Browser → /api/studio/generate (Vercel) → POST /render (this worker)
worker: generate.py → upload mp4/poster to Supabase Storage
        → studio_jobs.progress (live steps) → POST /api/studio/complete (Vercel)
Browser polls /api/studio/status the whole time.
```

When `STUDIO_WORKER_URL` is **not** set, the dashboard falls back to spawning the
pipeline locally (how it runs on the operator's machine) — so this worker only
matters for the deployed site.

## Endpoints

- `GET /health` — readiness (also checks ffmpeg is installed).
- `POST /render` — `{ jobId, product, beats, style }`, `Authorization: Bearer <secret>`. Returns `202` and renders in the background.

## Deploy to Railway (one time)

1. `railway login` (browser OAuth — you do this).
2. New project → **Deploy from GitHub repo** → pick `Akimbo-io/drinkbring-control`.
3. In the service **Settings**:
   - **Root Directory**: `tools/content-studio` (so this folder's `Dockerfile` is used).
   - **Networking → Generate Domain** (gives you a public `https://…up.railway.app` URL).
4. In **Variables**, set (see `.env.example`):
   ```
   STUDIO_WORKER_SECRET       # openssl rand -hex 32 — must match Vercel's value
   APP_URL                    # https://drinkbring-dashboard.vercel.app
   SUPABASE_URL               # same project as the app
   SUPABASE_SERVICE_ROLE_KEY
   KIE_API_KEY
   ELEVENLABS_API_KEY
   ANTHROPIC_API_KEY
   ELEVEN_VOICE_ID            # optional (the kit story voice)
   ```
5. Deploy. Verify: `curl https://<your-worker>.up.railway.app/health` → `{"ok": true, "ffmpeg": true, ...}`.

## Wire it to the dashboard (Vercel)

Add two Production env vars in Vercel, then redeploy:

```
STUDIO_WORKER_URL     = https://<your-worker>.up.railway.app
STUDIO_WORKER_SECRET  = <the same secret you set on Railway>
```

## Database

Apply `db/046_studio_jobs_progress.sql` (adds the `progress` column + a
service-role-only `studio_jobs_progress` RPC the worker writes to).

## Verify end to end

Open **Студио** on the deployed site, pick a product, generate. You should see
the step-by-step progress (script → images → voice → assemble → captions) and the
finished video, exactly like localhost.
