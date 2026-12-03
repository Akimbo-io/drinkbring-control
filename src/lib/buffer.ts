/**
 * Buffer GraphQL client — the publishing layer for the social agent.
 *
 * Why Buffer (decision 2026-06-12): one personal API key publishes to all
 * spec platforms (Facebook, Instagram, TikTok); Buffer maintains the
 * platform OAuth/token refresh, so we avoid per-platform app reviews entirely.
 *
 *   Endpoint:  POST https://api.buffer.com   (GraphQL)
 *   Auth:      Authorization: Bearer <BUFFER_API_KEY>
 *              (personal key from publish.buffer.com/settings/api — note keys
 *              expire, max 1 year, so rotation is an ops task)
 *   Docs:      https://developers.buffer.com
 *
 * Values are inlined into the query text (GraphQL string literals are
 * JSON-compatible) instead of using typed variables, so we don't depend on
 * Buffer's input type names staying stable.
 */

import { requireLiveMode } from "@/lib/app-settings";
import { serviceKey } from "@/lib/service-keys";

const ENDPOINT = "https://api.buffer.com";

export async function isBufferConfigured(): Promise<boolean> {
  return Boolean(await serviceKey("buffer"));
}

async function apiKey(): Promise<string> {
  const k = await serviceKey("buffer");
  if (!k) throw new Error("BUFFER_API_KEY is not set");
  return k;
}

/** Quote a string as a GraphQL string literal (JSON-compatible escaping). */
const gstr = (s: string) => JSON.stringify(s);

async function gql<T>(query: string): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await apiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Buffer HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const json = (await res.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) {
    throw new Error(`Buffer GraphQL: ${json.errors[0].message}`);
  }
  if (!json.data) throw new Error("Buffer GraphQL: empty response");
  return json.data;
}

// Module-level caches — fine per serverless instance; orgs/channels change rarely.
let cachedOrgId: string | null = null;
let cachedChannels: BufferChannel[] | null = null;
let channelsFetchedAt = 0;
const CHANNELS_TTL_MS = 5 * 60_000;

export async function getOrganizationId(): Promise<string> {
  const fromEnv = process.env.BUFFER_ORG_ID?.trim();
  if (fromEnv) return fromEnv;
  if (cachedOrgId) return cachedOrgId;
  const data = await gql<{ account: { organizations: Array<{ id: string }> } }>(
    `query GetOrganizations { account { organizations { id } } }`,
  );
  const id = data.account?.organizations?.[0]?.id;
  if (!id) throw new Error("Buffer: no organization on this account");
  cachedOrgId = id;
  return id;
}

export type BufferChannel = {
  id: string;
  name: string;
  displayName: string | null;
  service: string; // "facebook" | "instagram" | "tiktok" | ...
  isQueuePaused: boolean | null;
};

export async function listChannels(): Promise<BufferChannel[]> {
  if (cachedChannels && Date.now() - channelsFetchedAt < CHANNELS_TTL_MS) {
    return cachedChannels;
  }
  const orgId = await getOrganizationId();
  const data = await gql<{ channels: BufferChannel[] }>(
    `query GetChannels {
      channels(input: { organizationId: ${gstr(orgId)} }) {
        id
        name
        displayName
        service
        isQueuePaused
      }
    }`,
  );
  cachedChannels = data.channels ?? [];
  channelsFetchedAt = Date.now();
  return cachedChannels;
}

export type CreatePostOpts = {
  channelId: string;
  text: string;
  imageUrl?: string;
  videoUrl?: string;
  thumbnailUrl?: string;
  /** ISO 8601 UTC — schedules at this exact time; omit to add to the queue. */
  dueAt?: string;
};

/**
 * Create one post on one channel. Media must be PUBLICLY accessible URLs
 * (Buffer fetches them). Returns the Buffer post id. Refuses in test mode.
 */
export async function createPost(opts: CreatePostOpts): Promise<{ id: string }> {
  await requireLiveMode();
  const assets: string[] = [];
  if (opts.imageUrl) assets.push(`{ image: { url: ${gstr(opts.imageUrl)} } }`);
  if (opts.videoUrl) {
    const thumb = opts.thumbnailUrl
      ? `, thumbnailUrl: ${gstr(opts.thumbnailUrl)}`
      : "";
    assets.push(`{ video: { url: ${gstr(opts.videoUrl)}${thumb} } }`);
  }
  const mode = opts.dueAt
    ? `mode: customScheduled, dueAt: ${gstr(opts.dueAt)}`
    : `mode: addToQueue`;

  const data = await gql<{
    createPost:
      | { post: { id: string } }
      | { message: string }
      | null;
  }>(
    `mutation CreatePost {
      createPost(
        input: {
          text: ${gstr(opts.text)}
          channelId: ${gstr(opts.channelId)}
          schedulingType: automatic
          ${mode}
          ${assets.length ? `assets: [${assets.join(", ")}]` : ""}
        }
      ) {
        ... on PostActionSuccess {
          post { id }
        }
        ... on MutationError {
          message
        }
      }
    }`,
  );

  const result = data.createPost;
  if (result && "post" in result && result.post?.id) {
    return { id: result.post.id };
  }
  const msg =
    result && "message" in result ? result.message : "unknown createPost failure";
  throw new Error(`Buffer createPost: ${msg}`);
}

export type BufferPostStatus =
  | "draft" | "needs_approval" | "scheduled" | "sending" | "sent" | "error";

export type BufferPost = {
  id: string;
  status: BufferPostStatus;
  dueAt: string | null;
  sentAt: string | null;
  externalLink: string | null;
  error: { message: string } | null;
};

/**
 * Read one post back from Buffer: the state of a hand-off we made earlier.
 * `sent` + `sentAt` means it is live on the platform; `error` carries Buffer's
 * own reason (expired token, media rejected, ...). Same query the Buffer CLI
 * runs for `buffer posts get --id`.
 */
export async function getPost(id: string): Promise<BufferPost | null> {
  const data = await gql<{ post: BufferPost | null }>(
    `query GetPost {
      post(input: { id: ${gstr(id)} }) {
        id
        status
        dueAt
        sentAt
        externalLink
        error { message }
      }
    }`,
  );
  return data.post ?? null;
}
