/**
 * POST /api/catalog/refine
 *
 * The "Подобри с AI" button in the catalog review modal (PushModal). Takes the
 * operator's CURRENT description text, asks Claude to rewrite it into an
 * improved version (same quality contract as generation, but polishing an
 * existing draft rather than starting over), and returns it for the operator to
 * review/edit/keep.
 *
 * Touches NO store — it only rewrites text. The actual push to drinkbring.com
 * happens later via /api/cloudcart/push/commit.
 *
 * Logging is ON GENERATION, not on apply: every refinement is recorded to the
 * activity feed (/log) the moment it's produced — before = the text we were
 * handed, after = the rewrite — so the corpus of AI rewrites accumulates for
 * learning even when the operator discards a particular one.
 *
 * Body:    { cloudcart_id: number, text: string }
 * Returns: { description } | { error }
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { refineAiDescription } from "@/lib/ai-enrichment";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { logActivity } from "@/lib/activity-log";
import { canAfford, insufficientCredits, recordUsage } from "@/lib/credits";
import { costOf } from "@/lib/credits/pricing";
import { startJob, finishJob, failJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let body: {
    cloudcart_id?: number;
    text?: string;
    hint?: string;
    job_id?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }

  // Optional background-job id: when present the work registers a job, runs to
  // completion server-side and finishes it, so the rewrite survives the operator
  // navigating away. Absent = identical behaviour to before.
  const jobId =
    typeof body.job_id === "string" && body.job_id.trim() ? body.job_id : null;

  const cloudcartId = Number(body.cloudcart_id);
  const text = (body.text ?? "").trim();
  // The operator's instruction ("по-кратко", "наблегни на подаръка", …) — what
  // they want changed. Optional: blank = a general polish. Capped to keep the
  // prompt + the log tidy.
  const hint = (body.hint ?? "").trim().slice(0, 500);
  if (!Number.isFinite(cloudcartId) || cloudcartId <= 0) {
    return json({ error: "Липсва номер на продукт." }, 400);
  }
  if (!text) {
    return json({ error: "Няма описание за подобряване." }, 400);
  }

  let supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>;
  try {
    supabase = await getSupabaseServerClient();
  } catch (e) {
    return json({ error: `Supabase not configured: ${(e as Error).message}` }, 500);
  }

  // Product context (name/category/brand) sharpens the rewrite. The text to
  // improve comes from the request body — that's the operator's live edit.
  const { data: product, error: pErr } = await supabase
    .from("products")
    .select("name, category, brand_name")
    .eq("cloudcart_id", cloudcartId)
    .maybeSingle();

  if (pErr) {
    return json({ error: `Грешка при четене на продукта: ${pErr.message}` }, 500);
  }
  if (!product) {
    return json({ error: "Продуктът не е намерен." }, 404);
  }

  const p = product as {
    name: string;
    category: string | null;
    brand_name: string | null;
  };

  const charge = costOf("description.refine");
  const gate = await canAfford(charge.credits);
  if (!gate.ok) return insufficientCredits(gate);

  if (jobId) {
    await startJob({
      id: jobId,
      kind: "catalog.refine",
      label: "Подобрявам описание · " + (p.name ?? "продукт"),
      entityType: "product",
      entityId: String(cloudcartId),
    });
  }

  try {
    const description = await refineAiDescription({
      name: p.name,
      category: p.category,
      brand_name: p.brand_name,
      current_description: text,
      instruction: hint || null,
    });

    // ON GENERATION: log every rewrite, kept or not, as learning data. The
    // operator's instruction is the richest signal here ("what do people ask
    // the AI to change?") — kept in summary + metadata for later mining.
    await logActivity({
      action: "description.refine",
      entityType: "product",
      entityId: cloudcartId,
      entityLabel: p.name,
      status: "generated",
      summary: hint || null,
      before: text,
      after: description,
      mode: null,
      metadata: { instruction: hint || null },
    });

    await recordUsage({
      action: "description.refine",
      credits: charge.credits,
      rawUsd: charge.rawUsd,
      rawEur: charge.rawEur,
      entityType: "product",
      entityId: cloudcartId,
      entityLabel: p.name,
    });

    if (jobId) {
      await finishJob({ id: jobId, status: "ready", result: { description } });
    }

    return json({ description });
  } catch (e) {
    if (jobId) await failJob(jobId, (e as Error).message);
    return json({ error: (e as Error).message }, 502);
  }
}
