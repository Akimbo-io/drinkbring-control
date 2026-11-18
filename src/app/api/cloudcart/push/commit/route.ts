/**
 * POST /api/cloudcart/push/commit
 *
 * Live PATCH one product's description on CloudCart. Multi-gated:
 *
 *   1. Env flag CLOUDCART_PUSH_ENABLED must be exactly "true".
 *   2. Body must contain cloudcart_id AND text.
 *   3. Body must include `confirmed: true` (so a stray request can't fire one).
 *   4. dry_run: true overrides everything — logs as dry_run, does NOT PATCH.
 *
 * Re-fetches the current shop text BEFORE patching, stores it in the audit
 * log as `previous_text` so revert is one click.
 *
 * A live PATCH also refreshes two sibling copy fields:
 *   - short_description (subheading) when the body carries one — overwrites
 *     the shop's old subheading by design (operator saw/edited it in preview)
 *   - seo_description, re-derived ≤160 chars from the pushed text, so pushes
 *     gradually heal the legacy over-long metas
 *
 * Never bulk. Never any other product. One PATCH per call.
 */
import { NextResponse } from "next/server";
import { getProduct, patchProductDescription, toMetaDescription } from "@/lib/cloudcart";
import { generateSeoDescription, normalizeSubheading } from "@/lib/ai-enrichment";
import { recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { sanitizeHtml, MAX_DESCRIPTION_LENGTH } from "@/lib/sanitize";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { isLiveMode } from "@/lib/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PushBody = {
  cloudcart_id?: number;
  text?: string;
  /** Storefront subheading (plain text, one line). Optional — absent means
   *  "leave the shop's short_description untouched". */
  subheading?: string;
  /** Product TITLE (plain text). Optional — absent, blank, or unchanged means
   *  "leave the shop's name untouched". Used to lead the title with its
   *  category word. Changing it does not move the URL handle. */
  title?: string;
  confirmed?: boolean;
  dry_run?: boolean;
  previous_seen?: string; // the shop text the operator reviewed (preview-proof)
};

// Collapse whitespace so trivial formatting noise doesn't trip the comparison.
const normalizeForCompare = (s: string) => s.replace(/\s+/g, " ").trim();

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: PushBody;
  try {
    body = (await req.json()) as PushBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const ccId = Number(body.cloudcart_id);
  if (!Number.isFinite(ccId)) {
    return NextResponse.json({ error: "cloudcart_id required" }, { status: 400 });
  }
  const rawText = (body.text ?? "").trim();
  if (rawText.length === 0) {
    return NextResponse.json({ error: "text required" }, { status: 400 });
  }
  if (rawText.length > MAX_DESCRIPTION_LENGTH) {
    return NextResponse.json(
      {
        error: `description too long (${rawText.length} > ${MAX_DESCRIPTION_LENGTH} chars) — likely a runaway LLM output, refusing to push`,
      },
      { status: 400 },
    );
  }
  // Sanitize BEFORE confirming so what we log is what we'd actually send.
  const text = sanitizeHtml(rawText);
  if (text.length === 0) {
    return NextResponse.json(
      { error: "text was empty after HTML sanitisation" },
      { status: 400 },
    );
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: "confirmed:true required to push", hint: "this prevents accidental writes" },
      { status: 400 },
    );
  }
  // One plain-text line whatever the operator typed; null → don't touch the
  // shop's subheading.
  const subheading = normalizeSubheading(body.subheading);

  // Product title: plain text, tags stripped, capped. null → leave the shop's
  // name alone. Compared against the current live name below so an unchanged
  // title never triggers a needless rename.
  const rawTitle = (body.title ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const title = rawTitle.length > 0 ? rawTitle.slice(0, 200) : null;

  const dryRun = body.dry_run === true;
  const sb = await getSupabaseServerClient();

  // Fetch the CURRENT shop description first so we can record it. Even in
  // dry-run we want this for the diff display.
  let previousText: string | null = null;
  let previousName: string | null = null;
  try {
    const fresh = await getProduct(ccId);
    previousText =
      (fresh.data.attributes.description as string | null | undefined) ?? "";
    previousName =
      (fresh.data.attributes.name as string | null | undefined) ?? null;
  } catch (e) {
    return NextResponse.json(
      { error: `couldn't fetch current state: ${(e as Error).message}` },
      { status: 502 },
    );
  }

  // Persist the operator's approval on the product row itself (db/029) so
  // training-mode review work survives until live push is switched on. The
  // explicit "Симулирай" test (dry_run: true in the body) is NOT an approval
  // and never stamps; the Одобри button always sends dry_run: false, even when
  // the env gate later downgrades the call to a dry-run. Best-effort by design:
  // if the migration isn't applied yet, the update fails on the unknown column
  // and we continue silently — the audit log row still records everything.
  const stampApproval = async () => {
    try {
      const admin = getSupabaseAdminClient();
      if (!admin) return;
      const { error: approveErr } = await admin
        .from("products")
        .update({
          approved_text: text,
          approved_subheading: subheading,
          approved_at: new Date().toISOString(),
        } as never)
        .eq("cloudcart_id", ccId);
      if (approveErr) console.warn("approval stamp skipped:", approveErr.message);
    } catch (e) {
      console.warn("approval stamp skipped:", (e as Error).message);
    }
  };

  // Master safety switch — refuse all live PATCH unless live mode is on.
  const liveEnabled = await isLiveMode();

  const logEvent = (mode: "проба" | "на живо", status: "dry_run" | "pushed" | "failed") =>
    logActivity({
      action: "description.push",
      entityType: "product",
      entityId: ccId,
      summary: "AI описание",
      before: previousText,
      after: text,
      mode,
      status,
      metadata: { cloudcart_id: ccId, subheading, title },
    });

  if (dryRun || !liveEnabled) {
    // Training-mode approval (env off, operator pressed Одобри) — remember it.
    if (!dryRun) await stampApproval();
    const { data: logId, error: logErr } = await sb.rpc(
      "products_push_log_insert",
      {
        p_cloudcart_id: ccId,
        p_status: "dry_run",
        p_dry_run: true,
        p_previous_text: previousText,
        p_pushed_text: text,
        p_http_status: null,
        p_error_message: liveEnabled ? null : "тренировъчен режим (live_mode off)",
      },
    );
    if (logErr) console.error("push commit (dry-run) log insert failed:", logErr.message);
    await logEvent("проба", "dry_run");
    return NextResponse.json({
      ok: true,
      dry_run: true,
      reason: dryRun ? "requested" : "push disabled by env",
      previous_text: previousText,
      pushed_text: text,
      pushed_subheading: subheading,
      log_id: logId,
      log_write_error: logErr?.message ?? null,
    });
  }

  // Preview-proof: a live write requires the operator to have approved against
  // the CURRENT shop text. Compare what they saw (previous_seen, sanitised at
  // preview time) to the state we just fetched; if it changed in between — or no
  // preview value was sent — refuse and make them re-review.
  if (typeof body.previous_seen !== "string") {
    return NextResponse.json(
      { error: "preview_required", message: "Презареди прегледа преди качване в магазина." },
      { status: 428 },
    );
  }
  if (
    normalizeForCompare(sanitizeHtml(previousText ?? "")) !==
    normalizeForCompare(body.previous_seen)
  ) {
    return NextResponse.json(
      {
        error: "shop_changed",
        message:
          "Описанието в магазина се е променило, откакто го прегледа. Презареди, виж новото състояние и одобри отново.",
      },
      { status: 409 },
    );
  }

  // Live PATCH path. The preview-proof passed, so this is a real approval —
  // record it whatever the PATCH outcome (the audit log captures the outcome).
  await stampApproval();
  // Push the title only when it actually changed — never rename needlessly, and
  // never send `name` when the operator left it as the shop's current title.
  const nameToPush =
    title != null &&
    normalizeForCompare(title) !== normalizeForCompare(previousName ?? "")
      ? title
      : undefined;
  let httpStatus = 0;
  let errorMessage: string | null = null;
  try {
    // Meta for the text we're actually pushing, so it stays in sync and heals
    // legacy ones product by product. Written by the model rather than sliced
    // off the first 160 chars, which produced metas that stopped mid-sentence;
    // falls back to that truncation if the call fails, so a push never can.
    const aiMeta = await generateSeoDescription({
      name: nameToPush ?? previousName ?? "",
      text,
    });
    if (aiMeta) {
      const charge = costOf("product.seo");
      // Recorded, not gated: the meta is a side-effect of a push the operator
      // already committed to, and it degrades to truncation on its own.
      await recordUsage({
        action: "product.seo",
        credits: charge.credits,
        rawUsd: charge.rawUsd,
        rawEur: charge.rawEur,
        entityType: "product",
        entityLabel: nameToPush ?? previousName ?? String(ccId),
      });
    }
    const res = await patchProductDescription(ccId, text, {
      name: nameToPush,
      shortDescription: subheading ?? undefined,
      seoDescription: aiMeta ?? toMetaDescription(text),
    });
    httpStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `CloudCart ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`;
    }
  } catch (e) {
    errorMessage = (e as Error).message.slice(0, 300);
  }

  const ok = errorMessage == null;
  const { data: logId, error: logErr } = await sb.rpc(
    "products_push_log_insert",
    {
      p_cloudcart_id: ccId,
      p_status: ok ? "pushed" : "failed",
      p_dry_run: false,
      p_previous_text: previousText,
      p_pushed_text: text,
      p_http_status: httpStatus,
      p_error_message: errorMessage,
    },
  );
  await logEvent("на живо", ok ? "pushed" : "failed");

  // If the PATCH succeeded but we couldn't write the audit log, that's a
  // worse state than a failed PATCH — Frina would assume the row is logged.
  // Surface it loudly instead of returning 200.
  if (ok && logErr) {
    console.error("PATCH succeeded but audit log failed:", logErr.message);
    return NextResponse.json(
      {
        ok: false,
        pushed_but_log_failed: true,
        http_status: httpStatus,
        previous_text: previousText,
        pushed_text: text,
        error: `PATCH OK (HTTP ${httpStatus}) but audit log failed: ${logErr.message}. Run a resync and check the live shop.`,
      },
      { status: 500 },
    );
  }

  let markWarn: string | null = null;
  if (ok) {
    const { error: markErr } = await sb.rpc("products_mark_pushed", {
      p_cloudcart_id: ccId,
    });
    if (markErr) {
      console.error("products_mark_pushed failed:", markErr.message);
      markWarn = `Pushed and logged, but cloudcart_pushed_at not stamped (${markErr.message}). The product will reappear as pending — safe to re-approve, the PATCH is idempotent.`;
    }
  }

  return NextResponse.json(
    {
      ok,
      dry_run: false,
      http_status: httpStatus,
      previous_text: previousText,
      pushed_text: text,
      pushed_subheading: subheading,
      pushed_title: nameToPush ?? null,
      error: errorMessage,
      warning: markWarn,
      log_id: logId,
    },
    { status: ok ? 200 : 502 },
  );
}
