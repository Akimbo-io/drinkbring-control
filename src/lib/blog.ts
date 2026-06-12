/**
 * Read-layer for /blog (the SEO blog agent's screen).
 * Writes happen in the API routes via the service-role client.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type BlogPostRow = {
  id: number;
  slug: string;
  title: string;
  keyword: string;
  post_type: string;
  cluster: string | null;
  category: string | null;
  tags: string[];
  author: string;
  meta_title: string | null;
  meta_description: string | null;
  body_html: string;
  cover_image_url: string | null;
  status: "draft" | "in_review" | "published";
  warnings: string[];
  word_count: number;
  cloudcart_post_id: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

const LIST_COLUMNS =
  "id, slug, title, keyword, post_type, cluster, category, tags, author, meta_title, meta_description, body_html, cover_image_url, status, warnings, word_count, cloudcart_post_id, published_at, created_at, updated_at";

export async function getBlogPosts(limit = 50): Promise<BlogPostRow[]> {
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb
      .from("blog_posts")
      .select(LIST_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return [];
    return (data ?? []) as BlogPostRow[];
  } catch {
    return [];
  }
}
