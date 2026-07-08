/**
 * TEMP diagnostic route: GET /api/catalog/_srcdebug?name=...&category=...
 * Returns the full per-candidate source-search trace as JSON so we can see
 * exactly what each engine yields on prod. Auth-gated. Remove after diagnosis.
 */
import { NextResponse } from "next/server";
import { debugSourceSearch } from "@/lib/image-search";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  const url = new URL(req.url);
  const name = url.searchParams.get("name") ?? "";
  const category = url.searchParams.get("category");
  if (!name.trim()) return NextResponse.json({ error: "name required" }, { status: 400 });
  const trace = await debugSourceSearch(name, category);
  return NextResponse.json(trace);
}
