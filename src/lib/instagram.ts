/**
 * Instagram Graph API client — direct publishing to DrinkBring's own Instagram
 * account, no Buffer in between (decision 2026-10-22: Instagram only; TikTok
 * is not used, Facebook is not needed).
 *
 * Publishing is two steps on Meta's side:
 *   1. POST /{ig-user-id}/media          → a media CONTAINER (image or reel)
 *   2. POST /{ig-user-id}/media_publish  → the container goes live
 * Images are ready almost at once; a reel is processed for up to a few minutes
 * (container status_code IN_PROGRESS → FINISHED), so step 2 may happen on a
 * later cron tick (see instagram-queue.ts).
 *
 *   Env:  INSTAGRAM_USER_ID       the Instagram professional account id
 *         INSTAGRAM_ACCESS_TOKEN  either a System User token from DrinkBring's
 *                                 Business Manager (starts "EAA", never
 *                                 expires, goes to graph.facebook.com) or an
 *                                 Instagram Login token (starts "IG", 60 days,
 *                                 goes to graph.instagram.com)
 *   Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing
 *
 * Meta only fetches PUBLIC media URLs, and only JPEG for images: callers pass
 * the result of ensureJpegUrl() for images.
 */

const API_VERSION = "v23.0";

export function isInstagramConfigured(): boolean {
  return Boolean(process.env.INSTAGRAM_USER_ID?.trim() && process.env.INSTAGRAM_ACCESS_TOKEN?.trim());
}

function creds(): { userId: string; token: string; host: string } {
  const userId = process.env.INSTAGRAM_USER_ID?.trim();
  const token = process.env.INSTAGRAM_ACCESS_TOKEN?.trim();
  if (!userId || !token) throw new Error("INSTAGRAM_USER_ID / INSTAGRAM_ACCESS_TOKEN not set");
  const host = token.startsWith("IG") ? "graph.instagram.com" : "graph.facebook.com";
  return { userId, token, host };
}

async function graph<T>(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<T> {
  const { token, host } = creds();
  const qs = new URLSearchParams({ ...params, access_token: token });
  const url = `https://${host}/${API_VERSION}/${path}`;
  const res = await fetch(method === "GET" ? `${url}?${qs}` : url, {
    method,
    headers: method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : undefined,
    body: method === "POST" ? qs : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; error_user_msg?: string; code?: number };
  };
  if (!res.ok || json.error) {
    const e = json.error;
    const reason = e?.error_user_msg || e?.message || `HTTP ${res.status}`;
    throw new Error(`Instagram: ${reason}${e?.code ? ` (code ${e.code})` : ""}`);
  }
  return json;
}

/** Live probe for /settings: the account's @username. */
export async function getAccount(): Promise<{ id: string; username: string }> {
  const { userId } = creds();
  return graph("GET", userId, { fields: "id,username" });
}

export type ContainerOpts = {
  caption: string;
  imageUrl?: string;
  videoUrl?: string;
  coverUrl?: string;
};

/** Step 1: create the media container. Returns its id. */
export async function createContainer(opts: ContainerOpts): Promise<string> {
  const { userId } = creds();
  const params: Record<string, string> = { caption: opts.caption };
  if (opts.videoUrl) {
    params.media_type = "REELS";
    params.video_url = opts.videoUrl;
    params.share_to_feed = "true";
    if (opts.coverUrl) params.cover_url = opts.coverUrl;
  } else if (opts.imageUrl) {
    params.image_url = opts.imageUrl;
  } else {
    throw new Error("Instagram изисква снимка или видео");
  }
  const r = await graph<{ id?: string }>("POST", `${userId}/media`, params);
  if (!r.id) throw new Error("Instagram: no container id");
  return r.id;
}

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";

export async function getContainerStatus(id: string): Promise<{ code: ContainerStatus; detail: string | null }> {
  const r = await graph<{ status_code?: ContainerStatus; status?: string }>("GET", id, {
    fields: "status_code,status",
  });
  return { code: r.status_code ?? "IN_PROGRESS", detail: r.status ?? null };
}

/** Step 2: publish a FINISHED container. Returns the Instagram media id. */
export async function publishContainer(containerId: string): Promise<string> {
  const { userId } = creds();
  const r = await graph<{ id?: string }>("POST", `${userId}/media_publish`, { creation_id: containerId });
  if (!r.id) throw new Error("Instagram: publish returned no media id");
  return r.id;
}

/** Best-effort public link of a published post, for the Дневник entry. */
export async function getPermalink(mediaId: string): Promise<string | null> {
  try {
    const r = await graph<{ permalink?: string }>("GET", mediaId, { fields: "permalink" });
    return r.permalink ?? null;
  } catch {
    return null;
  }
}

/* ── row markers ──────────────────────────────────────────────────────────
   social_posts has no column for "which publisher" or "container id", so an
   Instagram hand-off is tracked in platform_post_id with a prefix (no
   migration needed):
     ig:queued          approved, waiting for scheduled_at (or the next tick)
     ig:container:<id>  container created, waiting for Meta to finish it
     <media id>         published (plain id, like any other platform id)
   The ig: prefix also keeps these rows out of the Buffer sync. */

export const IG_QUEUED = "ig:queued";
const CONTAINER_PREFIX = "ig:container:";

export const containerMarker = (id: string) => `${CONTAINER_PREFIX}${id}`;

export function parseMarker(v: string | null): { kind: "queued" } | { kind: "container"; id: string } | null {
  if (v === IG_QUEUED) return { kind: "queued" };
  if (v?.startsWith(CONTAINER_PREFIX)) return { kind: "container", id: v.slice(CONTAINER_PREFIX.length) };
  return null;
}

export type ContainerStep =
  | { kind: "publish" }
  | { kind: "wait" }
  | { kind: "fail"; reason: string };

/** What a container status means for the row. Pure, unit tested. */
export function planContainerStep(code: ContainerStatus, detail: string | null): ContainerStep {
  if (code === "FINISHED") return { kind: "publish" };
  if (code === "IN_PROGRESS") return { kind: "wait" };
  if (code === "PUBLISHED") return { kind: "fail", reason: "контейнерът вече е публикуван (провери профила, преди да пуснеш пак)" };
  if (code === "EXPIRED") return { kind: "fail", reason: "Instagram не обработи файла навреме (контейнерът изтече)" };
  return { kind: "fail", reason: detail?.trim() || "Instagram отказа файла" };
}
