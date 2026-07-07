import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Poll one studio job's live state. The browser hits this while a REMOTE render
 * runs on the worker: it returns the same step/progress the local NDJSON stream
 * would, plus the final video url once the worker's completion callback lands.
 */
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

  const job = new URL(req.url).searchParams.get("job");
  if (!job) {
    return NextResponse.json({ error: "job is required" }, { status: 400 });
  }

  const sb = await getSupabaseServerClient();
  const { data, error } = await sb
    .from("studio_jobs")
    .select("id, status, progress, video_url, poster_url, duration_sec, error_message")
    .eq("id", job)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });

  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
