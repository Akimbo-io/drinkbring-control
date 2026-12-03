/**
 * Per-integration health for /settings.
 *
 * Each entry says what's REQUIRED, what's PRESENT, and whether a live ping
 * succeeded (where applicable). The /settings page now reads this instead of
 * the old hardcoded status strings.
 *
 * Status semantics — only claim what the check actually proves:
 * - "connected"   → a live probe to the service succeeded (CloudCart ping,
 *                   Buffer channel list). Genuinely verified.
 * - "key_present" → the env key exists on the server, but nothing was pinged.
 *                   We do NOT call this "connected" in the UI.
 * - "configured"  → keys are loaded but the connection itself isn't made yet
 *                   (e.g. OAuth not completed, no Buffer channels).
 * - "missing"     → required keys are absent.
 * - "error"       → a live probe failed.
 *
 * `detail` is user-facing plain Bulgarian. Raw technical info (env var names,
 * API error strings) goes into `techDetail`, which the page renders inside a
 * collapsed "технически детайли" element.
 *
 * Adding a new integration: add an entry to STATIC and (optionally) a probe
 * branch to checkIntegration().
 */
import { ping as ccPing, getRateLimitInfo } from "@/lib/cloudcart";

export type IntegrationStatus =
  | "connected"
  | "key_present"
  | "configured"
  | "missing"
  | "error";

export type IntegrationCheck = {
  key: string;
  status: IntegrationStatus;
  /** Short status-line shown under the badge. Plain Bulgarian, no dev terms. */
  detail: string;
  /** Raw technical info (env var names, API errors) — collapsed in the UI. */
  techDetail?: string;
};

const STATIC: { key: string; envVars: string[] }[] = [
  { key: "supabase",  envVars: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"] },
  { key: "cloudcart", envVars: ["CLOUDCART_API_BASE", "CLOUDCART_API_KEY"] },
  { key: "anthropic", envVars: ["ANTHROPIC_API_KEY"] },
  { key: "openai",    envVars: ["OPENAI_API_KEY"] },
  // Publishing goes through Buffer (one key for FB/IG/TikTok) — the
  // old per-platform Meta/TikTok app entries are gone on purpose.
  { key: "buffer",    envVars: ["BUFFER_API_KEY"] },
  // Instagram can also go direct to Meta (no Buffer): instagram.ts.
  { key: "instagram", envVars: ["INSTAGRAM_USER_ID", "INSTAGRAM_ACCESS_TOKEN"] },
];

function envPresent(varName: string): boolean {
  const v = process.env[varName];
  return typeof v === "string" && v.trim().length > 0;
}

async function checkIntegration(key: string): Promise<IntegrationCheck> {
  const entry = STATIC.find((s) => s.key === key);
  if (!entry) return { key, status: "missing", detail: "няма проверка за тази връзка" };

  const missing = entry.envVars.filter((v) => !envPresent(v));
  if (missing.length > 0) {
    return {
      key,
      status: "missing",
      detail: "Чака се ключ за достъп. Добавя се от техническия екип.",
      techDetail: `липсват: ${missing.join(", ")}`,
    };
  }

  switch (key) {
    case "cloudcart": {
      const r = await ccPing();
      if (!r.ok) {
        return {
          key,
          status: "error",
          detail: "Връзката с CloudCart не отговаря.",
          techDetail: r.error ?? "ping fail",
        };
      }
      const rl = getRateLimitInfo();
      const parts: string[] = [];
      if (r.total != null) parts.push(`${r.total.toLocaleString("bg-BG")} продукта`);
      if (rl) parts.push(`лимит ${rl.limit}/мин${rl.limit < 800 ? " (може до 800)" : ""}`);
      return {
        key,
        status: "connected",
        detail: parts.join(" · ") || "Връзката работи.",
      };
    }
    case "buffer": {
      // Live probe: list the connected channels so /settings shows exactly
      // which platforms can receive posts.
      try {
        const { listChannels } = await import("@/lib/buffer");
        const channels = await listChannels();
        if (channels.length === 0) {
          return {
            key,
            status: "configured",
            detail: "Ключът работи, но в Buffer още няма свързани канали.",
          };
        }
        const services = [...new Set(channels.map((c) => c.service))].join(", ");
        return { key, status: "connected", detail: `канали: ${services}` };
      } catch (e) {
        return {
          key,
          status: "error",
          detail: "Свързването с Buffer не успя.",
          techDetail: (e as Error).message.slice(0, 120),
        };
      }
    }
    case "instagram": {
      try {
        const { getAccount } = await import("@/lib/instagram");
        const acc = await getAccount();
        return { key, status: "connected", detail: `профил @${acc.username}` };
      } catch (e) {
        return {
          key,
          status: "error",
          detail: "Връзката с Instagram не успя (ключът може да е изтекъл).",
          techDetail: (e as Error).message.slice(0, 120),
        };
      }
    }
    case "supabase":
    case "anthropic":
    case "openai":
      // We only check that the key exists — there is no live ping here, so we
      // don't claim "connected" in the UI.
      return { key, status: "key_present", detail: "ключът е въведен на сървъра" };
    default:
      return {
        key,
        status: "configured",
        detail: "Ключовете са въведени, но връзката още не е установена.",
      };
  }
}

/** Run all checks in parallel (CloudCart, Buffer and Instagram do network I/O). */
export async function getIntegrationStatuses(): Promise<Map<string, IntegrationCheck>> {
  const results = await Promise.all(STATIC.map((s) => checkIntegration(s.key)));
  return new Map(results.map((r) => [r.key, r]));
}
