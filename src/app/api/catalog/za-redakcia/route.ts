/**
 * /api/catalog/za-redakcia — the „За редакция“ tab of „За одобрение“.
 *
 * POST { force?: boolean }: bring the list up to date. Without `force` the slow
 *       live read runs only when the last check is older than 24h or a newer
 *       goods sheet was saved; „Обнови сега“ sends force: true.
 *
 * Read-only towards the shop: CloudCart GETs only, no Claude, no credits.
 * See src/lib/za-redakcia.ts and src/lib/za-redakcia-store.ts.
 */
import { getAuthUser, unauthorized } from "@/lib/auth";
import { refreshZaRedakcia } from "@/lib/za-redakcia-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// ~62 rate-limited CloudCart pages (variants + products) at 100 req/min.
export const maxDuration = 300;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return unauthorized();

  let force = false;
  try {
    const body = (await req.json()) as { force?: unknown };
    force = body?.force === true;
  } catch {
    // no body = a normal (non-forced) check
  }

  try {
    const result = await refreshZaRedakcia({
      force,
      userId: user.id,
      userEmail: user.email ?? null,
    });
    return json(result);
  } catch (e) {
    return json({ error: (e as Error).message || "Проверката не мина." }, 502);
  }
}
