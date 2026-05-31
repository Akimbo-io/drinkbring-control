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

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getSocialPosts(limit = 30): Promise<SocialPost[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("social_posts")
    .select(
      "id, channel, status, caption, asset_url, product_id, studio_job, scheduled_at, published_at, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as SocialPost[];
}
