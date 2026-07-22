/**
 * POST /api/social/videos/upload-url — mint a one-time signed upload URL so the
 * browser PUTs a video OR a still image DIRECTLY to the public `studio` bucket.
 *
 * Why signed-upload instead of multipart through this route: a Next Route
 * Handler on Vercel is capped at ~4.5MB request body, far too small for video.
 * The signed URL lets the file bypass the function entirely while writes stay
 * server-authorized (only this auth-gated route can mint the token).
 *
 * Flow (video): client calls this → uploadToSignedUrl(path, token, file) → then
 * calls POST /api/social/videos to register the publicUrl as a ready video, so
 * it joins the clip library.
 * Flow (image): client calls this → uploadToSignedUrl(…) → the publicUrl is used
 * straight as the post's asset_url. Nothing to register: a still needs no studio
 * job, and it re-appears in the picker by itself once a draft references it.
 *
 * Body: { filename }  →  { jobId, kind, path, token, publicUrl }
 */
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAuthUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "webm"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp"]);

/** ascii-safe storage-key fragment from a (possibly Cyrillic) filename. */
function keySlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "media"
  );
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: { filename?: string };
  try {
    body = (await req.json()) as { filename?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const filename = (body.filename ?? "").trim();
  if (!filename) {
    return NextResponse.json({ error: "filename required" }, { status: 400 });
  }

  const dot = filename.lastIndexOf(".");
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
  const kind = VIDEO_EXT.has(ext) ? "video" : IMAGE_EXT.has(ext) ? "image" : null;
  if (!kind) {
    return NextResponse.json(
      {
        error:
          "неподдържан формат — качи видео (mp4, mov, m4v, webm) или снимка (jpg, png, webp)",
      },
      { status: 400 },
    );
  }
  const base = keySlug(dot >= 0 ? filename.slice(0, dot) : filename);
  const jobId = `upload-${base}-${crypto.randomUUID().slice(0, 8)}`;
  const path = `uploads/${jobId}.${ext}`;

  const sb = getSupabaseAdminClient();
  if (!sb) {
    return NextResponse.json(
      { error: "needs SUPABASE_SERVICE_ROLE_KEY configured" },
      { status: 503 },
    );
  }

  const { data, error } = await sb.storage.from("studio").createSignedUploadUrl(path);
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "could not create upload url" },
      { status: 502 },
    );
  }
  const publicUrl = sb.storage.from("studio").getPublicUrl(path).data.publicUrl;
  return NextResponse.json({ jobId, kind, path: data.path, token: data.token, publicUrl });
}
