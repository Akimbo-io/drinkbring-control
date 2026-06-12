/**
 * Social posts loader. Reads from Supabase when configured.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type PostChannel = "facebook" | "instagram" | "tiktok" | "youtube" | "viber";
export type PostStatus = "draft" | "scheduled" | "published" | "failed";

export type SocialPost = {
  id: number;
  channel: PostChannel;
  status: PostStatus;
  caption: string | null;
  asset_url: string | null;
  product_id: number | null;
  studio_job: string | null;
  scheduled_at: string | null;
  published_at: string | null;
  created_at: string;
};

/**
 * Discriminated load result: `error` is null only when `posts` reflects the
 * actual database state. A missing connection or a failed query sets `error`
 * (technical reason — never show it to the user verbatim) so screens can
 * distinguish "really empty" from "couldn't load".
 */
export type SocialPostsResult = {
  posts: SocialPost[];
  error: string | null;
};

export async function getSocialPostsResult(limit = 30): Promise<SocialPostsResult> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return { posts: [], error: "supabase not configured" };
  }
  let sb: Awaited<ReturnType<typeof getSupabaseServerClient>>;
  try {
    sb = await getSupabaseServerClient();
  } catch (e) {
    return { posts: [], error: (e as Error).message };
  }
  const { data, error } = await sb
    .from("social_posts")
    .select(
      "id, channel, status, caption, asset_url, product_id, studio_job, scheduled_at, published_at, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { posts: [], error: error.message };
  return { posts: (data ?? []) as SocialPost[], error: null };
}

/** Back-compat wrapper for callers that only need the rows (e.g. the home dashboard). */
export async function getSocialPosts(limit = 30): Promise<SocialPost[]> {
  return (await getSocialPostsResult(limit)).posts;
}
