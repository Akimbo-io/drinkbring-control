/**
 * Personal Claude links ("Връзка с Claude"): the pure part (no I/O), so the
 * unit tests (scripts/_mcp-tokens.test.mts) cover it without a database.
 *
 * A link is https://<dashboard>/api/mcp/<token>. The token is 32 random bytes;
 * only its sha256 is stored (app_settings key `mcp_tokens`, see token-store.ts),
 * so a database read never reveals a working link. The plain token is shown
 * once, right after it is created.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const TOKEN_PREFIX = "dbc_";
/** 32 bytes as base64url = 43 characters. */
const TOKEN_RE = /^dbc_[A-Za-z0-9_-]{43}$/;

export const MAX_LABEL_LENGTH = 60;
/** Hard cap on links kept in the settings row (revoked ones included). */
export const MAX_TOKENS = 200;

export type McpTokenRecord = {
  /** Public id (shown in the list, used for revoke). Not secret. */
  id: string;
  /** sha256 hex of the plain token. */
  hash: string;
  /** Person's name as typed by the owner („Ива“). */
  label: string;
  /** The dashboard member the link acts as. */
  ownerUserId: string;
  ownerEmail: string | null;
  /** Owner who created the link. */
  createdBy: string | null;
  createdAt: string;
  revoked: boolean;
  revokedAt: string | null;
  revokedBy: string | null;
};

export type McpTokenStore = { version: 1; tokens: McpTokenRecord[] };

/** What the settings screen sees: everything except the hash. */
export type McpTokenView = Omit<McpTokenRecord, "hash"> & { lastUsedAt: string | null };

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export function newTokenId(): string {
  return randomBytes(6).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Shape check before any lookup: a typo'd or truncated link fails fast. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

/** Coerce whatever is stored in app_settings into a valid store. */
export function normalizeStore(raw: unknown): McpTokenStore {
  const r = raw as { version?: unknown; tokens?: unknown } | null;
  if (!r || r.version !== 1 || !Array.isArray(r.tokens)) return { version: 1, tokens: [] };
  const tokens = (r.tokens as Partial<McpTokenRecord>[]).filter(
    (t): t is McpTokenRecord =>
      !!t &&
      typeof t.id === "string" &&
      typeof t.hash === "string" &&
      /^[0-9a-f]{64}$/.test(t.hash) &&
      typeof t.ownerUserId === "string",
  );
  return { version: 1, tokens };
}

/**
 * Find the record for a plain token. Compares the hash against EVERY stored
 * hash with timingSafeEqual and never stops early, so the time taken does not
 * depend on which (or whether a) record matched. Revoked records are returned
 * too: the caller turns them into a clear "this link was stopped" answer.
 */
export function findTokenRecord(store: McpTokenStore, token: string): McpTokenRecord | null {
  if (!isWellFormedToken(token)) return null;
  const wanted = Buffer.from(hashToken(token), "hex");
  let found: McpTokenRecord | null = null;
  for (const rec of store.tokens) {
    const have = Buffer.from(rec.hash, "hex");
    const same = have.length === wanted.length && timingSafeEqual(have, wanted);
    if (same && !found) found = rec;
  }
  return found;
}

export type ResolveOutcome =
  | { ok: true; record: McpTokenRecord }
  | { ok: false; reason: "malformed" | "unknown" | "revoked" };

export function resolveToken(store: McpTokenStore, token: string): ResolveOutcome {
  if (!isWellFormedToken(token)) return { ok: false, reason: "malformed" };
  const rec = findTokenRecord(store, token);
  if (!rec) return { ok: false, reason: "unknown" };
  if (rec.revoked) return { ok: false, reason: "revoked" };
  return { ok: true, record: rec };
}

/** Bulgarian + English text for a rejected link (the 401 body). */
export function rejectionMessage(reason: "malformed" | "unknown" | "revoked" | "inactive" | "unconfigured"): string {
  switch (reason) {
    case "revoked":
      return "Тази връзка с Claude е спряна от собственик в Настройки. Поискай нова връзка. (This Claude link was revoked.)";
    case "inactive":
      return "Достъпът на този човек до таблото е спрян, затова и връзката с Claude не работи. (The dashboard member behind this link is deactivated.)";
    case "unconfigured":
      return "Връзката с Claude не е настроена на сървъра. Обади се на Anchor Media. (Server is missing its database configuration.)";
    default:
      return "Невалидна връзка с Claude. Провери дали адресът е копиран целият, или поискай нова в Настройки. (Unknown or malformed Claude link.)";
  }
}

export function cleanLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
  return v.length >= 2 ? v : null;
}

/** Pure add: returns the new store plus the plain token (shown once). */
export function addToken(
  store: McpTokenStore,
  input: { label: string; ownerUserId: string; ownerEmail: string | null; createdBy: string | null },
  now: Date = new Date(),
  gen: () => string = generateToken,
): { store: McpTokenStore; token: string; record: McpTokenRecord } {
  if (store.tokens.length >= MAX_TOKENS) {
    throw new Error("Твърде много връзки. Спри старите, които не се ползват.");
  }
  const token = gen();
  const record: McpTokenRecord = {
    id: newTokenId(),
    hash: hashToken(token),
    label: input.label,
    ownerUserId: input.ownerUserId,
    ownerEmail: input.ownerEmail,
    createdBy: input.createdBy,
    createdAt: now.toISOString(),
    revoked: false,
    revokedAt: null,
    revokedBy: null,
  };
  return { store: { version: 1, tokens: [...store.tokens, record] }, token, record };
}

/** Pure revoke (a flag, never a delete). Null when the id is unknown. */
export function revokeToken(
  store: McpTokenStore,
  id: string,
  by: string | null,
  now: Date = new Date(),
): McpTokenStore | null {
  const idx = store.tokens.findIndex((t) => t.id === id);
  if (idx < 0) return null;
  const cur = store.tokens[idx];
  if (cur.revoked) return store;
  const tokens = store.tokens.slice();
  tokens[idx] = { ...cur, revoked: true, revokedAt: now.toISOString(), revokedBy: by };
  return { version: 1, tokens };
}

/** Settings-screen view: newest first, hash stripped. */
export function toViews(store: McpTokenStore, lastUsed: Map<string, string>): McpTokenView[] {
  return store.tokens
    .map(({ hash: _hash, ...rest }) => ({ ...rest, lastUsedAt: lastUsed.get(rest.id) ?? null }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** The connector URL for a plain token. */
export function connectorUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/$/, "")}/api/mcp/${token}`;
}
