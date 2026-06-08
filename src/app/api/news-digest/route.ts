/**
 * GET /api/news-digest
 *
 * Generates the daily Bulgarian news digest and emails it via Resend.
 * Triggered by Vercel Cron (see vercel.json) or manually.
 *
 * Auth: if CRON_SECRET is set, the request must send `Authorization: Bearer <CRON_SECRET>`.
 *       Vercel Cron sends this header automatically when CRON_SECRET is configured.
 * Dry run: append `?dryRun=1` to return the generated digest WITHOUT sending the email.
 *
 * Required env:
 *   ANTHROPIC_API_KEY  — writes the digest
 *   RESEND_API_KEY     — DrinkBring's own Resend key (do NOT reuse another brand's)
 *   DIGEST_FROM        — sender, e.g. "DrinkBring брифинг <brief@drinkbring.com>"
 *                        (the domain must be verified in your Resend account)
 *   DIGEST_TO          — recipient (default: lazarova@drinkbring.com)
 *   CRON_SECRET        — shared secret guarding the endpoint (recommended)
 */

import { generateDigest } from "@/lib/news-digest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Opus generation of this digest takes ~90s; needs Vercel Pro/Fluid (Hobby caps at 60s).
// To run within 60s, set DIGEST_MODEL=claude-sonnet-4-6 (much faster).
export const maxDuration = 300;

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_TO = "lazarova@drinkbring.com";

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
  }

  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";

  let digest;
  try {
    digest = await generateDigest();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ ok: false, stage: "generate", error: message }, { status: 502 });
  }

  if (!digest) {
    return Response.json({ ok: true, sent: false, reason: "Няма нови новини за деня." });
  }

  if (dryRun) {
    return Response.json({ ok: true, sent: false, dryRun: true, digest });
  }

  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.DIGEST_FROM;
  const to = process.env.DIGEST_TO || DEFAULT_TO;
  if (!resendKey || !from) {
    return Response.json(
      { ok: false, stage: "send", error: "Липсва RESEND_API_KEY или DIGEST_FROM." },
      { status: 500 },
    );
  }

  const resp = await fetch(RESEND_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to,
      subject: digest.subject,
      html: digest.html,
      text: stripHtml(digest.html),
    }),
  });

  if (!resp.ok) {
    return Response.json(
      { ok: false, stage: "send", status: resp.status, error: await resp.text() },
      { status: 502 },
    );
  }

  const result = (await resp.json()) as { id?: string };
  return Response.json({ ok: true, sent: true, to, id: result.id, subject: digest.subject });
}
