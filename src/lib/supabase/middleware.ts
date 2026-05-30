import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Endpoints that authenticate themselves with their own secret header.
// They bypass the demo-cookie gate so external services can reach them.
const PUBLIC_ENDPOINTS = [
  "/api/cloudcart/webhook", // CloudCart → X-Webhook-Secret
  "/api/cron/sync-all",     // Supabase pg_cron → X-Cron-Secret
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

  // If Supabase isn't configured yet (local dev / demo), let everything through
  // except enforce a "demo" bypass cookie so the UI is still gated.
  if (!supabaseUrl || !supabaseKey) {
    const isAuthRoute = request.nextUrl.pathname.startsWith("/login");
    const hasDemo = request.cookies.get("dl_demo")?.value === "1";
    if (!isAuthRoute && !hasDemo) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }
    return response;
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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAuthRoute = request.nextUrl.pathname.startsWith("/login");
  const hasDemo = request.cookies.get("dl_demo")?.value === "1";

  if (!user && !isAuthRoute && !hasDemo) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return response;
}
