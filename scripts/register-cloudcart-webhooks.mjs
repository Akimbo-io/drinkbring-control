#!/usr/bin/env node
/**
 * Register the product.* webhooks on CloudCart, pointed at our handler.
 *
 *   node --env-file=.env scripts/register-cloudcart-webhooks.mjs \
 *        --url https://drinkbring-dashboard.example.com/api/cloudcart/webhook
 *
 * Idempotent: lists existing webhooks first; only registers events that
 * don't already point at this URL.
 *
 * The webhook handler verifies `X-Webhook-Secret` against the env var
 * `CLOUDCART_WEBHOOK_SECRET`. The same value is sent here as a
 * `request_headers` entry so CloudCart echoes it back on every fire.
 */
import process from "node:process";

const EVENTS = ["product.created", "product.updated", "product.deleted"];

const argv = (() => {
  const a = process.argv.slice(2);
  const get = (flag) => {
    const i = a.indexOf(flag);
    return i >= 0 ? a[i + 1] : null;
  };
  return {
    url: get("--url"),
    dryRun: a.includes("--dry-run"),
    delete: a.includes("--delete-all"),
  };
})();

if (!argv.url && !argv.delete) {
  console.error(
    "usage: node --env-file=.env scripts/register-cloudcart-webhooks.mjs --url <handler-url> [--dry-run]",
  );
  console.error("       node --env-file=.env scripts/register-cloudcart-webhooks.mjs --delete-all");
  process.exit(1);
}

const CC_BASE = process.env.CLOUDCART_API_BASE;
const CC_KEY = process.env.CLOUDCART_API_KEY;
const SECRET = process.env.CLOUDCART_WEBHOOK_SECRET;

if (!CC_BASE || !CC_KEY) {
  console.error("✗ missing CLOUDCART_API_BASE or CLOUDCART_API_KEY in .env");
  process.exit(1);
}
if (!SECRET && !argv.delete) {
  console.error(
    "✗ missing CLOUDCART_WEBHOOK_SECRET in .env (handler won't accept without it)",
  );
  process.exit(1);
}

const HEADERS = {
  "X-CloudCart-ApiKey": CC_KEY,
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
};

async function ccFetch(method, path, body) {
  const res = await fetch(`${CC_BASE}${path}`, {
    method,
    headers: HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`CloudCart ${method} ${path} → ${res.status}: ${text.slice(0, 400)}`);
  }
  return JSON.parse(text);
}

async function listAll() {
  const r = await ccFetch("GET", "/webhooks?page%5Bsize%5D=100");
  return r?.data ?? [];
}

async function main() {
  const existing = await listAll();
  console.log(`▶ existing webhooks: ${existing.length}`);
  for (const w of existing) {
    console.log(`   #${w.id} ${w.attributes.event} → ${w.attributes.url}`);
  }

  if (argv.delete) {
    if (argv.dryRun) {
      console.log(`(dry-run) would delete ${existing.length} webhooks`);
      return;
    }
    for (const w of existing) {
      await ccFetch("DELETE", `/webhooks/${w.id}`);
      console.log(`   ✗ deleted #${w.id}`);
    }
    console.log("✅ all webhooks removed");
    return;
  }

  console.log("");
  console.log(`▶ target URL: ${argv.url}`);
  console.log(`▶ events:     ${EVENTS.join(", ")}`);

  let created = 0;
  let skipped = 0;
  for (const event of EVENTS) {
    const hit = existing.find(
      (w) => w.attributes.event === event && w.attributes.url === argv.url,
    );
    if (hit) {
      console.log(`   = ${event} already registered (#${hit.id})`);
      skipped += 1;
      continue;
    }
    if (argv.dryRun) {
      console.log(`   (dry-run) would create ${event}`);
      continue;
    }
    const body = {
      data: {
        type: "webhooks",
        attributes: {
          url: argv.url,
          event,
          request_headers: { "X-Webhook-Secret": SECRET },
        },
      },
    };
    const r = await ccFetch("POST", "/webhooks", body);
    console.log(`   ✓ created ${event} (#${r.data.id})`);
    created += 1;
  }

  console.log("");
  console.log(`✅ done — created ${created}, kept ${skipped}`);
}

main().catch((e) => {
  console.error("");
  console.error("✗", e.message);
  process.exit(1);
});
