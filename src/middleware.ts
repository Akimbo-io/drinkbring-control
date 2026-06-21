import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // api/news-digest is excluded: it is guarded by its own CRON_SECRET, and the
    // Supabase auth redirect would otherwise bounce the cron trigger to /login.
    "/((?!_next/static|_next/image|favicon.ico|api/news-digest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
