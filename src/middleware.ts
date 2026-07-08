import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // api/news-digest and api/studio/complete are excluded: they are server-to-
    // server calls guarded by their own shared secret (CRON_SECRET / the studio
    // worker's STUDIO_WORKER_SECRET), not a browser session. Without the exclusion
    // the Supabase auth redirect bounces them to /login, so the render worker's
    // completion callback never lands and jobs hang at "running" forever.
    "/((?!_next/static|_next/image|favicon.ico|api/news-digest|api/studio/complete|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
