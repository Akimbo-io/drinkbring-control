import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getRequestActor } from "@/lib/request-actor";
import { getSupabaseAdminClient } from "./admin";

type CookieStore = Awaited<ReturnType<typeof cookies>>;

function cookieClient(cookieStore: CookieStore) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(toSet) {
          try {
            for (const { name, value, options } of toSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot set cookies. Middleware handles refresh.
          }
        },
      },
    },
  );
}

type ServerClient = ReturnType<typeof cookieClient>;

export async function getSupabaseServerClient(): Promise<ServerClient> {
  // Claude connector (src/lib/request-actor.ts): no browser session, no user
  // JWT to forward. The member was resolved from their personal link and every
  // permission check runs against that actor, so DB access uses the service
  // role, the same posture as the cron and the deferred jobs.
  if (getRequestActor()) {
    const admin = getSupabaseAdminClient();
    if (admin) return admin as unknown as ServerClient;
  }
  return cookieClient(await cookies());
}
