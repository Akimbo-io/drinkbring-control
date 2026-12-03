/**
 * Claude connector: personal links (pure, no DB, no network).
 *
 *   npx tsx --test scripts/_mcp-tokens.test.mts
 *
 * Guards: only the sha256 is stored, a token round-trips, unknown / malformed /
 * revoked links are rejected, revoke is a flag (never a delete), the settings
 * view never carries the hash, and the light rate limit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addToken,
  cleanLabel,
  connectorUrl,
  findTokenRecord,
  generateToken,
  hashToken,
  isWellFormedToken,
  normalizeStore,
  rejectionMessage,
  resolveToken,
  revokeToken,
  toViews,
  type McpTokenStore,
} from "../src/lib/mcp/token-core";
import { SlidingWindowLimiter } from "../src/lib/mcp/rate-limit";

const empty: McpTokenStore = { version: 1, tokens: [] };
const owner = { label: "Ива", ownerUserId: "u-iva", ownerEmail: "iva@example.com", createdBy: "u-frina" };

test("generated tokens are well-formed, unique and 256-bit", () => {
  const a = generateToken();
  const b = generateToken();
  assert.ok(isWellFormedToken(a));
  assert.notEqual(a, b);
  assert.equal(Buffer.from(a.slice(4), "base64url").length, 32);
});

test("malformed tokens are rejected before any lookup", () => {
  for (const t of ["", "dbc_", "dbc_short", `xyz_${"a".repeat(43)}`, `dbc_${"a".repeat(42)}!`, null, 42]) {
    assert.equal(isWellFormedToken(t), false, String(t));
  }
  assert.deepEqual(resolveToken(empty, "nope"), { ok: false, reason: "malformed" });
});

test("only the hash is stored, and the plain token resolves to its record", () => {
  const { store, token, record } = addToken(empty, owner);
  assert.equal(record.hash, hashToken(token));
  assert.equal(JSON.stringify(store).includes(token), false, "plain token must never be stored");
  const r = resolveToken(store, token);
  assert.ok(r.ok);
  assert.equal(r.ok && r.record.ownerUserId, "u-iva");
});

test("an unknown but well-formed token is rejected", () => {
  const { store } = addToken(empty, owner);
  assert.deepEqual(resolveToken(store, generateToken()), { ok: false, reason: "unknown" });
  assert.equal(findTokenRecord(store, generateToken()), null);
});

test("revoke is a flag, the link stops working, and nothing is removed", () => {
  const a = addToken(empty, owner);
  const b = addToken(a.store, { ...owner, label: "Фрина", ownerUserId: "u-frina" });
  const revoked = revokeToken(b.store, a.record.id, "u-owner", new Date("2026-10-29T10:00:00Z"));
  assert.ok(revoked);
  assert.equal(revoked!.tokens.length, 2, "revoke must not delete");
  const rec = revoked!.tokens.find((t) => t.id === a.record.id)!;
  assert.equal(rec.revoked, true);
  assert.equal(rec.revokedBy, "u-owner");
  assert.equal(rec.revokedAt, "2026-10-29T10:00:00.000Z");
  assert.deepEqual(resolveToken(revoked!, a.token), { ok: false, reason: "revoked" });
  // The other link keeps working.
  assert.ok(resolveToken(revoked!, b.token).ok);
  // Unknown id.
  assert.equal(revokeToken(b.store, "missing", null), null);
});

test("the settings view never includes the hash, newest first, with last-used", () => {
  const a = addToken(empty, owner, new Date("2026-10-01T00:00:00Z"));
  const b = addToken(a.store, { ...owner, label: "Фрина" }, new Date("2026-10-02T00:00:00Z"));
  const views = toViews(b.store, new Map([[a.record.id, "2026-10-28T08:00:00Z"]]));
  assert.equal(views[0].label, "Фрина");
  assert.equal(views[1].lastUsedAt, "2026-10-28T08:00:00Z");
  for (const v of views) assert.equal("hash" in v, false);
});

test("normalizeStore drops junk and keeps valid records", () => {
  const { store } = addToken(empty, owner);
  assert.deepEqual(normalizeStore(null), empty);
  assert.deepEqual(normalizeStore({ version: 2, tokens: [] }), empty);
  const mixed = normalizeStore({ version: 1, tokens: [...store.tokens, { id: "x", hash: "not-hex", ownerUserId: "u" }, null] });
  assert.equal(mixed.tokens.length, 1);
});

test("labels are cleaned; the connector URL is built without double slashes", () => {
  assert.equal(cleanLabel("  Ива   Петрова "), "Ива Петрова");
  assert.equal(cleanLabel("x"), null);
  assert.equal(cleanLabel(5), null);
  assert.equal(cleanLabel("a".repeat(100))!.length, 60);
  assert.equal(connectorUrl("https://x.app/", "dbc_t"), "https://x.app/api/mcp/dbc_t");
});

test("rejection messages are Bulgarian and explain what to do", () => {
  assert.match(rejectionMessage("revoked"), /спряна/);
  assert.match(rejectionMessage("unknown"), /Невалидна/);
  assert.match(rejectionMessage("inactive"), /спрян/);
});

test("rate limit: allows up to the limit per window, per key", () => {
  const l = new SlidingWindowLimiter(3, 1000);
  assert.ok(l.check("a", 0).ok);
  assert.ok(l.check("a", 10).ok);
  assert.ok(l.check("a", 20).ok);
  const blocked = l.check("a", 30);
  assert.equal(blocked.ok, false);
  assert.ok(!blocked.ok && blocked.retryAfterSec >= 1);
  assert.ok(l.check("b", 30).ok, "other links are not affected");
  assert.ok(l.check("a", 1001).ok, "window slides");
});
