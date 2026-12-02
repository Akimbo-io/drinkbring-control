// npx tsx --test scripts/_webhook-ack.test.mts
// What we answer CloudCart after a webhook. Pure function, no network.
//
// CloudCart switches a webhook OFF after 5 failed retries (and at once on most
// 4xx answers). Our handler used to answer 500 whenever processing failed, so
// one bad stretch (the shop API answering 402 in Oct 2026, a duplicate key in
// Jul 2026) silently turned all three product webhooks off for good.
import test from "node:test";
import assert from "node:assert/strict";
import { webhookAckStatus } from "../src/lib/cloudcart-webhook-ack";

test("processed fine: 200", () => {
  assert.equal(webhookAckStatus({ logged: true, dispatchError: null }), 200);
  assert.equal(webhookAckStatus({ logged: false, dispatchError: null }), 200);
});

test("processing failed but the event is saved: still 200, the nightly sync catches up", () => {
  assert.equal(
    webhookAckStatus({ logged: true, dispatchError: "CloudCart 402: Payment Required" }),
    200,
  );
  assert.equal(
    webhookAckStatus({ logged: true, dispatchError: "upsert: duplicate key value" }),
    200,
  );
});

test("processing failed and nothing was saved: 500, so CloudCart sends it again", () => {
  assert.equal(webhookAckStatus({ logged: false, dispatchError: "database unreachable" }), 500);
});

test("an empty error text counts as no error", () => {
  assert.equal(webhookAckStatus({ logged: false, dispatchError: "" }), 200);
});
