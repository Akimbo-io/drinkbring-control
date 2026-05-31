/**
 * POST /api/cloudcart/webhook
 *
 * Receives CloudCart webhooks. Auth pattern: when we register the webhook via
 * `POST /webhooks`, we include `request_headers: { "X-Webhook-Secret": <token> }`.
 * CloudCart echoes those headers on every fire. We check the header here
 * against env.CLOUDCART_WEBHOOK_SECRET.
 *
 * Flow:
 *   1. Read raw body (so we can log it even if parsing fails later).
 *   2. Check the secret. If wrong → log signature_ok=false, return 401.
 *   3. Insert audit row.
 *   4. Dispatch on event:
 *      - product.created / .updated → GET /products/{id} and upsert in Supabase
 *      - product.deleted            → mark our row availability=Discontinued
 *      - others (order.*, customer.*, category.*) → log only (Phase 3 will
 *        write them into dedicated tables)
 *   5. Mark processed.
 *
 * Idempotent: same event delivered twice is safe (same upsert).
 *
 * Local testing: use cloudflared / ngrok to expose http://localhost:3000.
 * Production: any always-on Node host (Vercel works, but watch the maxDuration
 * for slow CloudCart re-fetches).
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import {
  getProduct,
  indexIncluded,
  toProductRow,
} from "@/lib/cloudcart";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SECRET_HEADER = "x-webhook-secret"; // lower-case (Headers.get is case-insensitive but we'll be explicit)

/** Constant-time secret compare — prevents timing-based guessing. */
function safeSecretEq(a: string | null, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

type CcWebhookBody = {
  type?: string;             // event name might also live at top-level
  event?: string;
  data?: {
    type?: string;
    id?: string;
    attributes?: Record<string, unknown>;
  } | null;
};

function extractEvent(body: CcWebhookBody, req: Request): string | null {
  // CloudCart's exact payload shape isn't fully documented; we try a few
  // common spots so we don't drop a legitimate event because the key moved.
  if (typeof body.event === "string") return body.event;
  if (typeof body.type === "string" && body.type.includes(".")) return body.type;
  const headerEvent = req.headers.get("x-cloudcart-event");
  if (headerEvent) return headerEvent;
  return null;
}

// WR-07: be tolerant about where the product id lives — CloudCart's exact
// payload shape isn't documented, so try the obvious nesting then top-level.
function extractCcId(body: CcWebhookBody): string | null {
  const top = body as Record<string, unknown>;
  if (body.data?.id) return String(body.data.id);
  if (typeof top.id === "string" || typeof top.id === "number") return String(top.id);
  const attrs = body.data?.attributes as Record<string, unknown> | undefined;
  if (attrs && (typeof attrs.id === "string" || typeof attrs.id === "number")) {
    return String(attrs.id);
  }
  return null;
}

export async function POST(req: Request) {
  let rawBody = "";
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "could not read body" }, { status: 400 });
  }

  let parsed: CcWebhookBody = {};
  try {
    parsed = rawBody ? (JSON.parse(rawBody) as CcWebhookBody) : {};
  } catch {
    // keep going — log it as raw text so we can see what arrived
  }

  const expectedSecret = process.env.CLOUDCART_WEBHOOK_SECRET;
  const gotSecret = req.headers.get(SECRET_HEADER);
  const signatureOk = safeSecretEq(gotSecret, expectedSecret);

  const event = extractEvent(parsed, req) ?? "unknown";
  const ccId = extractCcId(parsed);

  // Always log first, even on bad signature — useful for catching attacks
  // and for debugging the early days where CloudCart's payload may surprise us.
  let logId: number | null = null;
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb.rpc("cloudcart_webhook_log", {
      p_event: event,
      p_cc_id: ccId,
      p_payload: parsed && Object.keys(parsed).length > 0 ? parsed : { raw: rawBody },
      p_signature_ok: signatureOk,
    });
    if (error) {
      // Surface to stderr — deploy logs catch it even when DB is down.
      console.error("cloudcart_webhook_log RPC failed:", error.message, {
        event,
        ccId,
        signatureOk,
      });
    } else {
      logId = Number(data);
    }
  } catch (e) {
    console.error("cloudcart_webhook_log threw:", (e as Error).message, {
      event,
      ccId,
      signatureOk,
    });
  }

  if (!signatureOk) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }

  // Dispatch
  let dispatchError: string | null = null;
  try {
    await dispatch(event, ccId);
  } catch (e) {
    dispatchError = (e as Error).message.slice(0, 500);
  }

  if (logId != null) {
    try {
      const sb = await getSupabaseServerClient();
      await sb.rpc("cloudcart_webhook_mark_processed", {
        p_id: logId,
        p_error: dispatchError,
      });
    } catch {
      // already logged; don't re-fail
    }
  }

  if (dispatchError) {
    return NextResponse.json(
      { ok: false, error: dispatchError, logId },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, logId });
}

async function dispatch(
  event: string,
  ccId: string | null,
): Promise<void> {
  if (event === "product.created" || event === "product.updated") {
    if (!ccId) throw new Error("missing product id in payload");
    try {
      const fresh = await getProduct(ccId);
      const ix = indexIncluded(fresh.included);
      const row = toProductRow(fresh.data, ix);
      if (!row) {
        // soft-deleted on their side — treat as delete
        await markDiscontinued(ccId);
        return;
      }
      const sb = await getSupabaseServerClient();
      const { error } = await sb.rpc("products_cloudcart_upsert", {
        p_rows: [row],
      });
      if (error) throw new Error(`upsert: ${error.message}`);
    } catch (e) {
      // 404 here means CloudCart fired the webhook then the product
      // disappeared (race). Treat as delete.
      if ((e as Error).message.includes("CloudCart 404")) {
        await markDiscontinued(ccId);
        return;
      }
      throw e;
    }
    return;
  }
  if (event === "product.deleted") {
    if (!ccId) throw new Error("missing product id in payload");
    await markDiscontinued(ccId);
    return;
  }
  // Other events (order.*, customer.*, category.*) are logged but not
  // processed yet — see Phase 3 in docs/cloudcart.md.
}

async function markDiscontinued(ccId: string): Promise<void> {
  const sb = await getSupabaseServerClient();
  const { error } = await sb.rpc("products_cloudcart_discontinue", {
    p_cc_id: Number(ccId),
  });
  if (error) throw new Error(`discontinue: ${error.message}`);
}

// GET returns a tiny health JSON so you can hit the URL in a browser to test
// the route is reachable before pointing CloudCart at it.
export async function GET() {
  return NextResponse.json({
    ok: true,
    note: "POST CloudCart webhook payloads here. Must include X-Webhook-Secret header.",
  });
}
