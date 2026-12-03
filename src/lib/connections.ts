/**
 * Настройки → Връзки, the server half: check every outside service for real and
 * say whose key it uses. Replaces integrations.ts (Dec 2026), which only looked
 * whether a key existed for half of them.
 *
 * Every check is a free call that changes nothing. They run together, each with
 * its own time limit, so one dead service cannot hold up the page for long.
 */
import { checkAnthropicKey } from "@/lib/anthropic";
import { checkBrandfetchKey } from "@/lib/brand-logo";
import { checkBufferKey } from "@/lib/buffer";
import { checkCloudcartKey } from "@/lib/cloudcart";
import { CONNECTIONS, type ConnectionInfo, type ConnectionView } from "@/lib/connections-info";
import { checkGeminiKey } from "@/lib/gemini";
import { checkCall, REJECTED, type KeyCheck } from "@/lib/key-check";
import { checkKieKey } from "@/lib/kie";
import { checkOpenaiKey } from "@/lib/openai";
import { forgetOwnKeys, ownKey } from "@/lib/own-keys";
import { checkResendKey } from "@/lib/resend";
import { serpApiAccount } from "@/lib/serpapi.mjs";
import { keySource, serviceKey, type Service } from "@/lib/service-keys";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

function checkSerpApiKey(key: string): Promise<KeyCheck> {
  let left: number | null = null;
  return checkCall(
    async (signal) => {
      const a = await serpApiAccount(key, signal);
      left = a.left;
      return new Response(null, { status: a.status });
    },
    async (res) => {
      if (!res.ok) return { result: "rejected", detail: REJECTED };
      if (left === null) return { result: "ok", detail: "Ключът е приет." };
      return left > 0
        ? { result: "ok", detail: `Остават ${left.toLocaleString("bg-BG")} търсения този месец.` }
        : { result: "attention", detail: "Търсенията за този месец свършиха." };
    },
  );
}

const CHECKS: Record<Service, (key: string) => Promise<KeyCheck>> = {
  cloudcart: checkCloudcartKey,
  anthropic: checkAnthropicKey,
  kie: checkKieKey,
  openai: checkOpenaiKey,
  serpapi: checkSerpApiKey,
  buffer: checkBufferKey,
  resend: checkResendKey,
  gemini: checkGeminiKey,
  brandfetch: checkBrandfetchKey,
};

/** Ask the service itself whether it accepts this key. */
export function checkKey(service: Service, key: string): Promise<KeyCheck> {
  return CHECKS[service](key);
}

async function checkDatabase(): Promise<ConnectionView> {
  const sb = getSupabaseAdminClient();
  const bad = (detail: string): ConnectionView => ({ id: "supabase", status: "error", detail, source: null });
  if (!sb) return bad("Липсват настройките за базата данни.");
  const { count, error } = await sb.from("products").select("id", { count: "exact", head: true });
  if (error) return bad("Базата данни не отговаря.");
  return {
    id: "supabase",
    status: "ok",
    detail: count != null ? `${count.toLocaleString("bg-BG")} продукта в таблото` : "Връзката работи.",
    source: null,
  };
}

async function viewOf(info: ConnectionInfo, forOwner: boolean): Promise<ConnectionView> {
  if (info.id === "supabase") return checkDatabase();
  const service = info.id;
  const source = await keySource(service);
  const key = await serviceKey(service);
  const own = await ownKey(service);
  const base: ConnectionView = {
    id: service,
    status: "off",
    detail: "Изключено, по избор.",
    source,
    ...(forOwner && own
      ? {
          last4: own.last4,
          changedAt: own.updatedAt,
          sender: typeof own.extra.from === "string" ? own.extra.from : null,
        }
      : {}),
  };
  if (!key) {
    return info.optional && source !== "broken"
      ? base
      : { ...base, status: "error", detail: source === "broken" ? "Записаният ключ не може да се прочете. Въведи го наново." : "Няма ключ." };
  }
  const c = await checkKey(service, key);
  const status = c.result === "ok" ? "ok" : c.result === "rejected" ? "error" : "attention";
  if (source === "broken") {
    return {
      ...base,
      status: status === "error" ? "error" : "attention",
      detail: "Собственият ключ не може да се прочете, въведи го наново. Дотогава се ползва ключът от сървъра.",
    };
  }
  return { ...base, status, detail: c.detail };
}

export async function getConnections(forOwner: boolean): Promise<ConnectionView[]> {
  // The page and the save endpoint do not share memory: read fresh, so a key just saved shows.
  forgetOwnKeys();
  return Promise.all(
    CONNECTIONS.map((info) =>
      viewOf(info, forOwner).catch(
        (): ConnectionView => ({ id: info.id, status: "attention", detail: "Проверката не успя.", source: null }),
      ),
    ),
  );
}
