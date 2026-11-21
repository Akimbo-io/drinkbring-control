/**
 * When the Claude ACCOUNT is the problem (empty prepaid credit, rejected key),
 * the error that reaches the screen must say so in Bulgarian, never „опитай пак“.
 * Every network call is stubbed: no real (paid) API request is made.
 *
 * Run: npx tsx --test scripts/_claude-account.test.mts
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  AnthropicHttpError,
  CLAUDE_BAD_KEY,
  CLAUDE_NO_CREDIT,
  CLAUDE_NO_KEY,
  ClaudeAccountError,
  callClaude,
  claudeAccountProblem,
} from "../src/lib/anthropic";
import { askVisionYesNo, describeVisionFailures, resetVisionCheckState } from "../src/lib/vision-check";

// The body Anthropic really sends for an empty account (seen in cron_runs, Nov 2026).
const NO_CREDIT_BODY = JSON.stringify({
  type: "error",
  error: {
    type: "invalid_request_error",
    message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
  },
});
const BAD_KEY_BODY = JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
const BAD_REQUEST_BODY = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "max_tokens: field required" } });

const realFetch = globalThis.fetch;
const realKey = process.env.ANTHROPIC_API_KEY;
const realOpenAi = process.env.OPENAI_API_KEY;
let calls = 0;

function answerWith(status: number, body: string) {
  globalThis.fetch = (async () => {
    calls += 1;
    return { ok: status === 200, status, text: async () => body, json: async () => JSON.parse(body) };
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  calls = 0;
  process.env.ANTHROPIC_API_KEY = "test-key";
  delete process.env.OPENAI_API_KEY;
  resetVisionCheckState();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
  if (realOpenAi === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = realOpenAi;
});

test("empty account is recognised from the reply text, not the 400 alone", () => {
  assert.equal(claudeAccountProblem(400, NO_CREDIT_BODY), CLAUDE_NO_CREDIT);
  assert.equal(claudeAccountProblem(400, BAD_REQUEST_BODY), null);
  assert.equal(claudeAccountProblem(401, BAD_KEY_BODY), CLAUDE_BAD_KEY);
  assert.equal(claudeAccountProblem(529, "overloaded"), null);
});

test("callClaude on an empty account throws the Bulgarian reason, status and body kept", async () => {
  answerWith(400, NO_CREDIT_BODY);
  await assert.rejects(callClaude({ system: "s", user: "u" }), (e: unknown) => {
    assert.ok(e instanceof ClaudeAccountError);
    assert.ok(e instanceof AnthropicHttpError, "callers that read status/body keep working");
    assert.equal(e.status, 400);
    assert.equal(e.body, NO_CREDIT_BODY);
    assert.equal(e.message, CLAUDE_NO_CREDIT);
    assert.match(e.message, /[А-Яа-я]/, "Bulgarian, so every humanizeError passes it through");
    assert.match(e.message, /не е „Баланс“/, "points away from the in-app balance");
    return true;
  });
  assert.equal(calls, 1);
});

test("an ordinary bad request stays a plain AnthropicHttpError", async () => {
  answerWith(400, BAD_REQUEST_BODY);
  await assert.rejects(callClaude({ system: "s", user: "u" }), (e: unknown) => {
    assert.ok(e instanceof AnthropicHttpError);
    assert.ok(!(e instanceof ClaudeAccountError));
    return true;
  });
});

test("a missing key says so in Bulgarian and makes no request", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  answerWith(200, "{}");
  await assert.rejects(callClaude({ system: "s", user: "u" }), (e: unknown) => {
    assert.equal((e as Error).message, CLAUDE_NO_KEY);
    return true;
  });
  assert.equal(calls, 0);
});

test("photo check still reports 'Claude няма кредит' (reads status/body, not the message)", async () => {
  answerWith(400, NO_CREDIT_BODY);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const r = await askVisionYesNo({ prompt: "bottle?", buf: png, contentType: "image/png", label: "test" });
  assert.equal(r.answered, false);
  assert.match(describeVisionFailures(r.failures), /Claude няма кредит/);
});
