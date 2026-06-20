/**
 * Server-side readers for the "Дневник" audit-trail page (/log).
 *
 * Merges every storefront-touching action the dashboard records into one
 * time-sorted feed (newest first):
 *
 *   - products_push_log  (db/017 + db/022) — AI-description pushes
 *   - price_push_log     (db/023 + db/025) — competitor-driven price changes
 *   - blog_posts         (db/027)          — published SEO articles
 *   - social_posts       (db/004)          — published / failed social posts
 *
 * Defensive by construction: every source is read independently and a failed
 * or missing table degrades to an empty slice — the page renders whatever the
 * other sources returned, never a crash.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type AuditKind = "description" | "price" | "blog" | "social";

/** Same vocabulary as ModeBadge: тренировка/проба vs на живо. */
export type AuditMode = "проба" | "на живо";

/** Normalized machine status; the UI maps these to Bulgarian labels. */
export type AuditStatus =
  | "dry_run"
  | "pushed"
  | "reverted"
  | "failed"
  | "rejected"
  | "published";

export type AuditEntry = {
  /** Unique across sources — e.g. "price-42". Stable React key. */
  id: string;
  /** ISO timestamp of the action. */
  at: string;
  kind: AuditKind;
  /** Product / article name (or a calm fallback). */
  title: string;
  /** Public URL where one exists (product page, blog article). */
  url: string | null;
  /** Display string: previous price / description snippet. */
  before: string | null;
  /** Display string: what was sent / published. */
  after: string | null;
  mode: AuditMode;
  status: AuditStatus;
  /** Operator email when the log row recorded one. */
  actor: string | null;
  /** True only when the row can be undone from the Дневник UI. */
  revertable: boolean;
  /** Payload the price-revert dialog needs (price entries only). */
  priceRevert?: {
    cloudcartId: number;
    variantId: number;
    previousPriceEur: number;
    pushedPriceEur: number | null;
  };
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

type Sb = NonNullable<Awaited<ReturnType<typeof client>>>;

/** Plain-text snippet of a (possibly HTML) description for the table cell. */
function snippet(text: string | null | undefined, max = 110): string | null {
  if (!text) return null;
  const plain = text
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}

function formatEur(value: number | null | undefined): string | null {
  return value == null ? null : `${Number(value).toFixed(2)} €`;
}

/** products lookup (name + url) for the push-log rows' product_id FKs. */
async function loadProducts(
  sb: Sb,
  ids: number[],
): Promise<Map<number, { name: string; url: string | null }>> {
  const map = new Map<number, { name: string; url: string | null }>();
  if (ids.length === 0) return map;
  try {
    const { data, error } = await sb
      .from("products")
      .select("id, name, url")
      .in("id", ids);
    if (error) {
      console.error("audit-log products lookup failed:", error.message);
      return map;
    }
    for (const row of (data ?? []) as { id: number; name: string; url: string | null }[]) {
      map.set(row.id, { name: row.name, url: row.url });
    }
  } catch (e) {
    console.error("audit-log products lookup failed:", (e as Error).message);
  }
  return map;
}

/**
 * user_id → email for the actor column. Needs the service-role client
 * (auth.users is not anon-readable); without it the column stays empty.
 */
async function loadActorEmails(userIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (userIds.length === 0) return map;
  const admin = getSupabaseAdminClient();
  if (!admin) return map;
  try {
    const { data, error } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (error) {
      console.error("audit-log listUsers failed:", error.message);
      return map;
    }
    for (const u of data.users) {
      if (u.email) map.set(u.id, u.email);
    }
  } catch (e) {
    console.error("audit-log listUsers failed:", (e as Error).message);
  }
  return map;
}

type DescriptionRow = {
  id: number;
  product_id: number | null;
  cloudcart_id: number;
  status: AuditStatus;
  dry_run: boolean;
  previous_text: string | null;
  pushed_text: string | null;
  user_id: string | null;
  created_at: string;
};

async function readDescriptionRows(sb: Sb, limit: number): Promise<DescriptionRow[]> {
  try {
    const { data, error } = await sb
      .from("products_push_log")
      .select(
        "id, product_id, cloudcart_id, status, dry_run, previous_text, pushed_text, user_id, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) {
      console.error("audit-log products_push_log failed:", error.message);
      return [];
    }
    return (data ?? []) as DescriptionRow[];
  } catch (e) {
    console.error("audit-log products_push_log failed:", (e as Error).message);
    return [];
  }
}

type PriceRow = {
  id: number;
  product_id: number | null;
  cloudcart_id: number;
  variant_id: number;
  status: AuditStatus;
  dry_run: boolean;
  previous_price_eur: number | null;
  pushed_price_eur: number | null;
  user_id: string | null;
  created_at: string;
};

async function readPriceRows(sb: Sb, limit: number): Promise<PriceRow[]> {
  try {
    const { data, error } = await sb
      .from("price_push_log")
      .select(
        "id, product_id, cloudcart_id, variant_id, status, dry_run, previous_price_eur, pushed_price_eur, user_id, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) {
      console.error("audit-log price_push_log failed:", error.message);
      return [];
    }
    return (data ?? []) as PriceRow[];
  } catch (e) {
    console.error("audit-log price_push_log failed:", (e as Error).message);
    return [];
  }
}

type BlogRow = {
  id: number;
  title: string;
  slug: string;
  cloudcart_post_id: number | null;
  published_at: string | null;
  created_at: string;
};

async function readBlogRows(sb: Sb, limit: number): Promise<BlogRow[]> {
  try {
    const { data, error } = await sb
      .from("blog_posts")
      .select("id, title, slug, cloudcart_post_id, published_at, created_at")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(limit);
    if (error) {
      console.error("audit-log blog_posts failed:", error.message);
      return [];
    }
    return (data ?? []) as BlogRow[];
  } catch (e) {
    console.error("audit-log blog_posts failed:", (e as Error).message);
    return [];
  }
}

type SocialRow = {
  id: number;
  channel: string;
  status: "published" | "failed";
  caption: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

async function readSocialRows(sb: Sb, limit: number): Promise<SocialRow[]> {
  try {
    const { data, error } = await sb
      .from("social_posts")
      .select("id, channel, status, caption, published_at, created_at, updated_at")
      .in("status", ["published", "failed"])
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) {
      console.error("audit-log social_posts failed:", error.message);
      return [];
    }
    return (data ?? []) as SocialRow[];
  } catch (e) {
    console.error("audit-log social_posts failed:", (e as Error).message);
    return [];
  }
}

const CHANNEL_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  viber: "Viber",
};

/**
 * The merged audit feed for /log — newest first, up to `limit` entries.
 *
 * A price entry is revertable only when it is the NEWEST live row for its
 * product (a later live push supersedes it; a later revert already undid it)
 * and the log captured the previous price to restore.
 */
export async function getAuditLog(limit = 100): Promise<AuditEntry[]> {
  const sb = await client();
  if (!sb) return [];

  const [descRows, priceRows, blogRows, socialRows] = await Promise.all([
    readDescriptionRows(sb, limit),
    readPriceRows(sb, limit),
    readBlogRows(sb, limit),
    readSocialRows(sb, limit),
  ]);

  const productIds = Array.from(
    new Set(
      [...descRows, ...priceRows]
        .map((r) => r.product_id)
        .filter((id): id is number => id != null),
    ),
  );
  const userIds = Array.from(
    new Set(
      [...descRows, ...priceRows]
        .map((r) => r.user_id)
        .filter((id): id is string => id != null),
    ),
  );
  const [products, actors] = await Promise.all([
    loadProducts(sb, productIds),
    loadActorEmails(userIds),
  ]);

  const productTitle = (productId: number | null, cloudcartId: number) =>
    (productId != null ? products.get(productId)?.name : null) ??
    `Продукт №${cloudcartId}`;
  const productUrl = (productId: number | null) =>
    (productId != null ? products.get(productId)?.url : null) ?? null;

  const entries: AuditEntry[] = [];

  for (const r of descRows) {
    entries.push({
      id: `description-${r.id}`,
      at: r.created_at,
      kind: "description",
      title: productTitle(r.product_id, r.cloudcart_id),
      url: productUrl(r.product_id),
      before: snippet(r.previous_text),
      after: snippet(r.pushed_text),
      mode: r.dry_run ? "проба" : "на живо",
      status: r.status,
      actor: r.user_id ? (actors.get(r.user_id) ?? null) : null,
      revertable: false,
    });
  }

  // Newest LIVE state per product: a "pushed" row is revertable only while
  // nothing live (newer push or revert) came after it. Rows arrive newest
  // first, so the first live row seen per cloudcart_id is the current state.
  const newestLivePriceRow = new Map<number, number>();
  for (const r of priceRows) {
    if (r.dry_run || (r.status !== "pushed" && r.status !== "reverted")) continue;
    if (!newestLivePriceRow.has(r.cloudcart_id)) {
      newestLivePriceRow.set(r.cloudcart_id, r.id);
    }
  }

  for (const r of priceRows) {
    const revertable =
      r.status === "pushed" &&
      !r.dry_run &&
      r.previous_price_eur != null &&
      newestLivePriceRow.get(r.cloudcart_id) === r.id;
    entries.push({
      id: `price-${r.id}`,
      at: r.created_at,
      kind: "price",
      title: productTitle(r.product_id, r.cloudcart_id),
      url: productUrl(r.product_id),
      before: formatEur(r.previous_price_eur),
      after: formatEur(r.pushed_price_eur),
      mode: r.dry_run ? "проба" : "на живо",
      status: r.status,
      actor: r.user_id ? (actors.get(r.user_id) ?? null) : null,
      revertable,
      priceRevert: revertable
        ? {
            cloudcartId: r.cloudcart_id,
            variantId: r.variant_id,
            previousPriceEur: Number(r.previous_price_eur),
            pushedPriceEur: r.pushed_price_eur != null ? Number(r.pushed_price_eur) : null,
          }
        : undefined,
    });
  }

  for (const r of blogRows) {
    entries.push({
      id: `blog-${r.id}`,
      at: r.published_at ?? r.created_at,
      kind: "blog",
      title: r.title,
      url: `https://drinkbring.com/article/${r.slug}`,
      before: null,
      after: r.cloudcart_post_id
        ? `Публикувана в блога на магазина (статия №${r.cloudcart_post_id})`
        : "Публикувана в блога на магазина",
      mode: "на живо",
      status: "published",
      actor: null,
      revertable: false,
    });
  }

  for (const r of socialRows) {
    entries.push({
      id: `social-${r.id}`,
      at: r.published_at ?? r.updated_at ?? r.created_at,
      kind: "social",
      title: `Публикация в ${CHANNEL_LABEL[r.channel] ?? r.channel}`,
      url: null,
      before: null,
      after: snippet(r.caption),
      mode: "на живо",
      status: r.status === "failed" ? "failed" : "published",
      actor: null,
      revertable: false,
    });
  }

  entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return entries.slice(0, limit);
}
