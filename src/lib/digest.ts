/**
 * News digest loader for /digest and the Pulse card.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { DigestItem } from "@/lib/news-digest";

export type NewsDigest = {
  id: number;
  digest_date: string; // YYYY-MM-DD
  lead_md: string;
  items: DigestItem[];
  sources: { id: string; name: string; fetched: number; error?: string }[];
  items_scanned: number;
  model: string | null;
  created_at: string;
  updated_at: string;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getDigests(limit = 14): Promise<NewsDigest[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("news_digests")
    .select(
      "id, digest_date, lead_md, items, sources, items_scanned, model, created_at, updated_at",
    )
    .order("digest_date", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as NewsDigest[];
}

export async function getLatestDigest(): Promise<NewsDigest | null> {
  const all = await getDigests(1);
  return all[0] ?? null;
}
