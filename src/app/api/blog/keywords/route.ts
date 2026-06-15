/**
 * POST /api/blog/keywords — free Bulgarian keyword research.
 * Google Autocomplete expansion, classified by intent. ~10–15s per seed.
 */
import { NextResponse } from "next/server";
import { mineKeywords } from "@/lib/blog-keywords";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { seed?: string };
  try {
    body = (await req.json()) as { seed?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const seed = (body.seed ?? "").trim();
  if (!seed || seed.length > 60) {
    return NextResponse.json({ error: "ключовата дума е задължителна (до 60 знака)" }, { status: 400 });
  }
  const buckets = await mineKeywords(seed);
  const total = Object.values(buckets).reduce((n, b) => n + b.length, 0);
  return NextResponse.json({ ok: true, seed, total, buckets });
}
