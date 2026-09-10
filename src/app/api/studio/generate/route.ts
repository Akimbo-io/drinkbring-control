import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStudioJob, finishStudioJob, uploadStudioArtifacts } from "@/lib/studio";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOfUsd, UNIT_USD } from "@/lib/credits/pricing";
import {
  DEFAULT_STYLE_ID,
  isStudioStyleId,
  DEFAULT_DURATION,
  isStudioDuration,
  beatsForDuration,
} from "@/lib/studio-styles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby cap

type StudioProductInput = {
  sku?: string | null;
  name: string;
  category?: string | null;
  brand_name?: string | null;
  description?: string | null;
  image?: string | null;
  price?: number | null;
  currency?: string | null;
  url?: string | null;
};

function slugFromProduct(p: StudioProductInput): string {
  const fromUrl = (p.url ?? "").split("/").filter(Boolean).pop() ?? "";
  const base = fromUrl || (p.sku ? `sku-${p.sku}` : "product");
  return base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "product";
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();
  let body: { product?: StudioProductInput; seconds?: number; beats?: number; style?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "invalid JSON body" }), { status: 400 });
  }
  const product = body.product;
  if (!product || !product.name) {
    return new Response(JSON.stringify({ error: "product (with name) is required" }), { status: 400 });
  }
  // Target length drives everything: derive the beat count from the requested
  // seconds (the pipeline sizes narration to `seconds` too). Fall back to the
  // default duration; still accept a raw `beats` from an out-of-date client.
  const seconds = isStudioDuration(body.seconds) ? body.seconds : DEFAULT_DURATION;
  // Unknown/missing style falls back to the historical look rather than 400ing,
  // so an out-of-date client still renders something sensible.
  const style = isStudioStyleId(body.style) ? body.style : DEFAULT_STYLE_ID;
  const beats = body.seconds === undefined && typeof body.beats === "number"
    ? Math.min(Math.max(body.beats, 4), 8)
    : beatsForDuration(seconds, style);

  // Cost scales with the image count: one storyboard call + one kie.ai image
  // per scene (voiceover is free-tier). A beat may carry up to 3 scenes (12
  // total max), so gate on a conservative estimate; the actual charge below is
  // recorded from the real image count the pipeline reports in "done".
  const estImages = Math.min(beats + 4, 12);
  const charge = costOfUsd(UNIT_USD.storyboard + estImages * UNIT_USD.kieImage);
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  const jobId = `${slugFromProduct(product)}-${randomUUID().slice(0, 8)}`;

  // ── Remote render (production) ────────────────────────────────────────────
  // The Python + ffmpeg pipeline can't run in a Vercel function, so when a
  // render worker is configured we register the job, hand it off, and return
  // immediately. The worker renders, uploads to Storage, reports progress into
  // studio_jobs, and calls /api/studio/complete when done; the browser polls
  // /api/studio/status. (No worker configured -> fall through to the local
  // spawn below, which is how it runs on the operator's machine.)
  const workerUrl = process.env.STUDIO_WORKER_URL?.replace(/\/$/, "");
  if (workerUrl) {
    await startStudioJob({
      id: jobId,
      productUrl: product.url ?? null,
      productName: product.name,
      beats,
    });
    void logActivity({
      action: "studio.generate",
      entityType: "studio_job",
      entityId: jobId,
      entityLabel: product.name,
      url: product.url ?? null,
      status: "generated",
      metadata: { beats, seconds, style, remote: true },
    });
    try {
      const r = await fetch(`${workerUrl}/render`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.STUDIO_WORKER_SECRET ?? ""}`,
        },
        body: JSON.stringify({ jobId, product, beats, seconds, style }),
      });
      if (!r.ok) {
        const detail = (await r.text().catch(() => "")).slice(0, 200);
        await finishStudioJob({
          id: jobId,
          status: "failed",
          errorMessage: `render worker rejected: ${r.status} ${detail}`.slice(0, 500),
        });
        return new Response(
          JSON.stringify({ error: "Услугата за видео е недостъпна в момента. Опитай пак." }),
          { status: 502, headers: { "content-type": "application/json" } },
        );
      }
    } catch (e) {
      await finishStudioJob({
        id: jobId,
        status: "failed",
        errorMessage: `render worker unreachable: ${(e as Error).message}`.slice(0, 500),
      });
      return new Response(
        JSON.stringify({ error: "Услугата за видео е недостъпна в момента. Опитай пак." }),
        { status: 502, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ event: "remote", job: jobId }), {
      status: 202,
      headers: { "content-type": "application/json" },
    });
  }

  const csDir = join(process.cwd(), "tools", "content-studio");
  const script = join(csDir, "pipeline", "generate.py");

  // Video rendering shells out to the local-only tools/content-studio pipeline
  // (Python + ffmpeg, ~276MB), which is deliberately excluded from the Vercel
  // bundle to stay under the 300MB serverless cap. On any environment where it
  // is absent (i.e. production) fail loudly and clearly instead of letting the
  // spawn ENOENT surface as a generic "Грешка при генерирането". No credits are
  // charged here: recordUsage only runs when the pipeline reports "done".
  if (process.env.VERCEL || !existsSync(script)) {
    return new Response(
      JSON.stringify({
        error:
          "Видео генерирането работи само локално, на машината на оператора (Content Studio не е наличен в облака).",
      }),
      { status: 501, headers: { "content-type": "application/json" } },
    );
  }

  // Pass the product via a temp file to dodge argv/Cyrillic encoding issues.
  const tmp = mkdtempSync(join(tmpdir(), "studio-"));
  const productFile = join(tmp, "product.json");
  writeFileSync(productFile, JSON.stringify(product), { encoding: "utf-8" });

  // Register the job in Supabase before we start streaming. Fire-and-forget:
  // if Supabase is misconfigured we still want the generation to proceed and
  // the user to see their video — they just won't see it in "Моите видеа".
  startStudioJob({
    id: jobId,
    productUrl: product.url ?? null,
    productName: product.name,
    beats,
  }).catch(() => {});

  // Record the action against the worker who started it, in request scope where
  // cookies are available (the deferred close handler below may not have them).
  void logActivity({
    action: "studio.generate",
    entityType: "studio_job",
    entityId: jobId,
    entityLabel: product.name,
    url: product.url ?? null,
    status: "generated",
    metadata: { beats, seconds, style },
  });

  const pythonBin = process.platform === "win32" ? "python" : "python3";
  const child = spawn(
    pythonBin,
    [script, "--product-file", productFile, "--job", jobId, "--beats", String(beats), "--seconds", String(seconds), "--style", style],
    { cwd: csDir, env: { ...process.env, PYTHONIOENCODING: "utf-8" } },
  );

  const encoder = new TextEncoder();
  let sawDone = false;
  let cancelled = false;
  let stderrBuf = "";
  let doneEvent: { video?: string; poster?: string; duration?: number; images?: number } | null = null;
  let errorMsg: string | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // The browser may abort mid-generation (modal closed). After cancel()
      // the controller is dead and enqueue()/close() throw — swallow those so
      // the bookkeeping below (finishStudioJob) always runs and jobs never
      // hang as "running" forever.
      const safeEnqueue = (data: Uint8Array) => {
        try {
          controller.enqueue(data);
        } catch {
          // stream already cancelled — nobody is listening
        }
      };
      const safeClose = () => {
        try {
          controller.close();
        } catch {
          // already closed/cancelled
        }
      };
      const send = (obj: unknown) => safeEnqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      send({ event: "job", job: jobId });

      // forward python stdout JSON lines as-is; also capture the terminal event
      // (done/error) so we can persist final status to Supabase.
      let buf = "";
      const captureTerminal = (line: string) => {
        try {
          const ev = JSON.parse(line) as Record<string, unknown>;
          if (ev.event === "done") {
            sawDone = true;
            doneEvent = {
              video: ev.video as string,
              poster: ev.poster as string,
              duration: ev.duration as number,
              images: ev.images as number | undefined,
            };
          } else if (ev.event === "error") {
            errorMsg = (ev.message as string) ?? null;
          }
        } catch {
          // not JSON we care about
        }
      };
      child.stdout.setEncoding("utf-8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          captureTerminal(line);
          safeEnqueue(encoder.encode(line + "\n"));
        }
      });

      child.stderr.setEncoding("utf-8");
      child.stderr.on("data", (chunk: string) => {
        stderrBuf = (stderrBuf + chunk).slice(-2000);
      });

      child.on("error", (err) => {
        const msg = `failed to start pipeline: ${err.message}`;
        send({ event: "error", message: msg });
        finishStudioJob({ id: jobId, status: "failed", errorMessage: msg }).catch(() => {});
        safeClose();
      });

      child.on("close", (code) => {
        if (cancelled && !sawDone) {
          // The client aborted and cancel() already marked the job
          // cancelled — don't overwrite that with a "failed" status from
          // the killed process's exit code.
          safeClose();
          return;
        }
        if (buf.trim()) {
          captureTerminal(buf.trim());
          safeEnqueue(encoder.encode(buf.trim() + "\n"));
        }
        if (!sawDone && code !== 0) {
          const msg = errorMsg ?? `pipeline exited with code ${code}`;
          send({ event: "error", message: msg, stderr: stderrBuf.slice(-600) });
          finishStudioJob({
            id: jobId,
            status: "failed",
            errorMessage: msg.slice(0, 500),
          }).catch(() => {});
          safeClose();
        } else if (sawDone && doneEvent) {
          // Push the artifacts to Supabase Storage so the video survives
          // restarts/redeploys; fall back to the local path if upload fails.
          const local = doneEvent;
          void (async () => {
            const stored = await uploadStudioArtifacts(jobId).catch(() => ({
              videoUrl: null,
              posterUrl: null,
            }));
            const videoUrl = stored.videoUrl ?? local.video ?? null;
            const posterUrl = stored.posterUrl ?? local.poster ?? null;
            await finishStudioJob({
              id: jobId,
              status: "ready",
              videoUrl,
              posterUrl,
              durationSec: local.duration,
            }).catch(() => {});
            // Charge only now that the clip is truly done, from the REAL image
            // count the pipeline reported (multi-scene beats vary it). We're
            // past the request scope (no cookies), so meter with the
            // service-role client and attribute it to the captured worker.
            const actual = costOfUsd(
              UNIT_USD.storyboard + (local.images ?? beats) * UNIT_USD.kieImage,
            );
            await recordUsage(
              {
                action: "video.generate",
                credits: actual.credits,
                rawUsd: actual.rawUsd,
                rawEur: actual.rawEur,
                entityType: "studio_job",
                entityId: jobId,
                entityLabel: product.name,
                metadata: { beats, seconds, style },
              },
              { system: true, actorUserId: user.id },
            );
            // Tell the browser the durable URL (it already played the local
            // one from the pipeline's own "done" line).
            send({ event: "stored", video: videoUrl, poster: posterUrl });
            safeClose();
          })();
        } else {
          safeClose();
        }
      });
    },
    cancel() {
      // The user closed the modal mid-generation: kill the pipeline and mark
      // the job so it doesn't sit as "running" forever. If the pipeline had
      // already emitted "done", the close handler still persists "ready".
      cancelled = true;
      child.kill();
      if (!sawDone) {
        finishStudioJob({ id: jobId, status: "cancelled" }).catch(() => {});
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
