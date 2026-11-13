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
 *   4. Dispatch on payload shape:
 *      - Top-level ARRAY of product objects (CloudCart's real product webhook
 *        shape — [{ id, name, url, active, variants, ... }]). No event field is
 *        sent, so we cannot tell created/updated apart: refetch each id and
 *        upsert; an element with active=no → mark Discontinued.
 *      - { event, data } object (synthetic tests / other event families):
 *        product.created/.updated → refetch + upsert; product.deleted →
 *        Discontinued; others → log only (Phase 3 writes dedicated tables).
 *   5. Mark processed.
 *   6. Answer 200 once the event is saved, even if processing failed (see
 *      src/lib/cloudcart-webhook-ack.ts: a 500 makes CloudCart disable the
 *      webhook after 5 retries).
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
import { getSupabaseSystemClient } from "@/lib/supabase/system";
import { webhookAckStatus } from "@/lib/cloudcart-webhook-ack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A single product refetch can wait on the CloudCart rate-limiter (~60s worst
// case), so give the handler headroom beyond the old 30s.
export const maxDuration = 60;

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

// The real CloudCart product webhook delivers a top-level ARRAY of flat product
// objects (NOT the JSON:API { data, included } shape the REST API returns, and
// with no event field). We only need the id — full data (incl. the correct
// availability) comes from refetching the product.
type CcWebhookProduct = { id?: unknown; active?: unknown };

// A product-ish element: an object carrying at least one field the real product
// payload always has. Keeps future order/customer event arrays (which would be
// registered to this same URL) from being dispatched as products.
function looksLikeProduct(el: unknown): el is CcWebhookProduct {
  return (
    el != null &&
    typeof el === "object" &&
    !Array.isArray(el) &&
    ("active" in el || "variants" in el || "url" in el)
  );
}

// Classify as a product batch if ANY element looks like a product — a single
// null / junk element must not make us drop the whole delivery (that would
// silently lose the real product deltas, the exact bug this handler fixes).
function isProductArray(x: unknown): x is CcWebhookProduct[] {
  return Array.isArray(x) && x.some(looksLikeProduct);
}

/** A CloudCart product id is a positive integer; reject anything else rather
 *  than String()-coercing an array/object into a wrong or bogus id. */
function validCcId(id: unknown): string | null {
  if (typeof id === "number" && Number.isInteger(id) && id > 0) return String(id);
  if (typeof id === "string" && /^\d+$/.test(id.trim())) return id.trim();
  return null;
}

// Cap products processed per delivery so a pathological bulk array can't blow
// maxDuration; the nightly sync reconciles anything skipped.
const MAX_PRODUCTS_PER_WEBHOOK = 20;

// Stop refetching this long before maxDuration so cloudcart_webhook_mark_processed
// still runs. Each refetch can wait on the CloudCart rate-limiter, so leave slack.
const DISPATCH_BUDGET_MS = 45_000;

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

  let parsed: unknown = {};
  try {
    parsed = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    // keep going — log it as raw text so we can see what arrived
  }

  const expectedSecret = process.env.CLOUDCART_WEBHOOK_SECRET;
  const gotSecret = req.headers.get(SECRET_HEADER);
  const signatureOk = safeSecretEq(gotSecret, expectedSecret);

  // The real product webhook is a top-level array with no event field; the
  // { event, data } object shape only shows up in synthetic tests / other
  // event families. Handle both.
  const products = isProductArray(parsed) ? parsed : null;
  const event = products
    ? "product.updated"
    : extractEvent(parsed as CcWebhookBody, req) ?? "unknown";
  const ccId = products
    ? products.length === 1 && products[0].id != null
      ? String(products[0].id)
      : null
    : extractCcId(parsed as CcWebhookBody);

  const hasPayload =
    !!products || (parsed != null && typeof parsed === "object" && Object.keys(parsed).length > 0);

  // Always log first, even on bad signature — useful for catching attacks
  // and for debugging the early days where CloudCart's payload may surprise us.
  let logId: number | null = null;
  try {
    const sb = await getSupabaseSystemClient();
    const { data, error } = await sb.rpc("cloudcart_webhook_log", {
      p_event: event,
      p_cc_id: ccId,
      p_payload: hasPayload ? (parsed as object) : { raw: rawBody },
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
  let deferred = 0;
  try {
    if (products) {
      ({ deferred } = await dispatchProducts(products, Date.now() + DISPATCH_BUDGET_MS));
    } else {
      await dispatch(event, ccId);
    }
  } catch (e) {
    dispatchError = (e as Error).message.slice(0, 500);
  }
  if (deferred > 0) {
    console.warn(`cloudcart webhook: ${deferred} product(s) deferred to nightly sync (cap/deadline)`, { logId });
  }

  if (logId != null) {
    try {
      const sb = await getSupabaseSystemClient();
      await sb.rpc("cloudcart_webhook_mark_processed", {
        p_id: logId,
        p_error: dispatchError,
      });
    } catch {
      // already logged; don't re-fail
    }
  }

  if (dispatchError) {
    // Saved with its error = acknowledged (200): CloudCart disables a webhook
    // after 5 failed retries, and the nightly sync reconciles what this one
    // missed. Only an event we could not even save asks for a retry (500).
    console.error("cloudcart webhook: processing failed", { logId, event, ccId, dispatchError });
    return NextResponse.json(
      { ok: false, error: dispatchError, logId, deferred },
      { status: webhookAckStatus({ logged: logId != null, dispatchError }) },
    );
  }
  return NextResponse.json({ ok: true, logId, deferred });
}

/**
 * Real product webhook: a top-level array. We can't tell created/updated/deleted
 * apart (no event field), so REFETCH each product and upsert — the refetch's
 * toProductRow yields the correct availability (InStock / OutOfStock /
 * Discontinued), so we never guess from the array's `active` flag (a temporarily
 * hidden product is OutOfStock, not Discontinued).
 *
 * Only per-element failures mark the run failed. Hitting the cap or the wall-clock
 * deadline is NORMAL for a big bulk edit and is reported as a deferred count (the
 * nightly sync reconciles it) WITHOUT marking the delivery failed.
 */
async function dispatchProducts(
  items: CcWebhookProduct[],
  deadlineAt: number,
): Promise<{ deferred: number }> {
  const errors: string[] = [];
  let i = 0;
  for (; i < items.length; i++) {
    if (i >= MAX_PRODUCTS_PER_WEBHOOK || Date.now() >= deadlineAt) break;
    const id = validCcId(items[i].id);
    if (!id) {
      errors.push(`element ${i}: missing/invalid id`);
      continue;
    }
    try {
      await upsertFromCloudCart(id);
    } catch (e) {
      errors.push(`#${id}: ${(e as Error).message}`);
    }
  }
  const deferred = items.length - i;
  if (errors.length) throw new Error(errors.join("; ").slice(0, 500));
  return { deferred };
}

/** Refetch one product by id and upsert it; a 404 / soft-delete → Discontinued. */
async function upsertFromCloudCart(ccId: string): Promise<void> {
  try {
    const fresh = await getProduct(ccId);
    const ix = indexIncluded(fresh.included);
    const row = toProductRow(fresh.data, ix);
    if (!row) {
      // soft-deleted on their side — treat as delete
      await markDiscontinued(ccId);
      return;
    }
    const sb = await getSupabaseSystemClient();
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
}

async function dispatch(
  event: string,
  ccId: string | null,
): Promise<void> {
  if (event === "product.created" || event === "product.updated") {
    if (!ccId) throw new Error("missing product id in payload");
    await upsertFromCloudCart(ccId);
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
  const sb = await getSupabaseSystemClient();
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
