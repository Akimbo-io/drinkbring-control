import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Endpoints that authenticate themselves with their own secret header.
// They bypass the session gate so external services can reach them.
const PUBLIC_ENDPOINTS = [
  "/api/cloudcart/webhook",     // CloudCart → X-Webhook-Secret
  "/api/cron/sync-all",         // Supabase pg_cron → X-Cron-Secret
  "/api/cron/news-digest",      // Supabase pg_cron → X-Cron-Secret
  "/api/cron/blog-autodraft",   // Supabase pg_cron → X-Cron-Secret
  "/api/cron/blog-autonomous",  // Supabase pg_cron → X-Cron-Secret
  "/api/cron/sync-discounts",   // Supabase pg_cron → X-Cron-Secret
];

function isPublicEndpoint(pathname: string): boolean {
  return PUBLIC_ENDPOINTS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  // Always let self-authenticating endpoints through.
  if (isPublicEndpoint(request.nextUrl.pathname)) return response;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const isAuthRoute = request.nextUrl.pathname.startsWith("/login");

  // Auth is required. If Supabase isn't configured, only /login is reachable
  // (the form there reports the missing config); everything else redirects in.
  if (!supabaseUrl || !supabaseKey) {
    if (isAuthRoute) return response;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // getUser() revalidates the token against Supabase — do not trust getSession()
  // in middleware. A valid session is the ONLY way past this gate now.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  // Already signed in but sitting on /login → send to the dashboard.
  if (user && isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return response;
}
