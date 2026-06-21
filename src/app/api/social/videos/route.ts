/**
 * /api/social/videos — the video library behind the social composer.
 *
 *   GET  → list all postable videos (ready studio jobs with a video URL):
 *          both AI-generated clips and manually uploaded ones.
 *   POST → register a just-uploaded video (the binary was already PUT to the
 *          public `studio` bucket via a signed upload URL from
 *          /api/social/videos/upload-url) as a ready studio job so it appears
 *          in the library.
 *
 * Nothing here touches the live shop or Buffer — it only catalogs videos that
 * live in OUR storage. Posting happens separately via /api/social/posts +
 * /api/social/publish.
 */
import { NextResponse } from "next/server";
import { getAuthUser, unauthorized } from "@/lib/auth";
import { getReadyStudioJobs, insertUploadedVideo } from "@/lib/studio";
import { logActivity } from "@/lib/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAuthUser())) return unauthorized();
  const jobs = await getReadyStudioJobs(300);
  const videos = jobs.map((j) => ({
    id: j.id,
    name: j.product_name ?? "Видео",
    video_url: j.video_url,
    poster_url: j.poster_url,
    duration_sec: j.duration_sec,
    created_at: j.created_at,
    uploaded: j.beats === 0, // beats=0 marks a manual upload vs a generated clip
    // The product this clip was generated for (null for manual uploads), so the
    // composer can show a "this video → this product" card.
    product: j.product
      ? {
          name: j.product.name ?? j.product_name ?? null,
          image: j.product.image,
          price: j.product.price,
          currency: j.product.currency,
          category: j.product.category,
          brand_name: j.product.brand_name,
          sku: j.product.sku,
        }
      : null,
  }));
  return NextResponse.json({ videos });
}

type RegisterBody = {
  id?: string;
  name?: string;
  videoUrl?: string;
  posterUrl?: string | null;
};

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();
  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const id = (body.id ?? "").trim();
  const videoUrl = (body.videoUrl ?? "").trim();
  const posterUrl = body.posterUrl?.trim() || null;
  if (!id || !videoUrl) {
    return NextResponse.json({ error: "id and videoUrl required" }, { status: 400 });
  }
  // Only accept URLs that live in OUR public Storage. This keeps the route honest
  // (the binary really was uploaded via the signed URL) and stops an arbitrary
  // external URL from being registered and later fetched/published by Buffer.
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supaUrl) {
    return NextResponse.json({ error: "needs NEXT_PUBLIC_SUPABASE_URL configured" }, { status: 503 });
  }
  const ownPrefix = `${supaUrl}/storage/v1/object/public/`;
  const fromOwnStorage = (u: string) => u.startsWith(ownPrefix);
  if (!fromOwnStorage(videoUrl)) {
    return NextResponse.json({ error: "videoUrl must point to our own storage" }, { status: 400 });
  }
  if (posterUrl && !fromOwnStorage(posterUrl)) {
    return NextResponse.json({ error: "posterUrl must point to our own storage" }, { status: 400 });
  }
  const ok = await insertUploadedVideo({
    id,
    name: (body.name ?? "Качено видео").slice(0, 200),
    videoUrl,
    posterUrl,
  });
  if (!ok) {
    return NextResponse.json(
      { error: "needs SUPABASE_SERVICE_ROLE_KEY configured" },
      { status: 503 },
    );
  }

  await logActivity({
    action: "social.video",
    entityType: "studio_job",
    entityId: id,
    entityLabel: (body.name ?? "Качено видео").slice(0, 200),
    status: "uploaded",
  });
  return NextResponse.json({ ok: true, id }, { status: 201 });
}
