import { cookies } from "next/headers";
import { LocaleProvider } from "@/components/layout/locale-provider";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let userEmail: string | null = null;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabaseUrl) {
    try {
      const supabase = await getSupabaseServerClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      userEmail = user?.email ?? null;
    } catch {
      userEmail = null;
    }
  }

  if (!userEmail) {
    const c = await cookies();
    if (c.get("dl_demo")?.value === "1") {
      userEmail = c.get("dl_demo_email")?.value ?? "frina@drinkbring.com";
    }
  }

  return (
    <LocaleProvider>
      <div className="flex min-h-screen">
        <Sidebar />
        <div className="flex flex-1 flex-col min-w-0">
          <Topbar userEmail={userEmail} />
          <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
            <div className="mx-auto max-w-7xl space-y-8">{children}</div>
          </main>
        </div>
      </div>
    </LocaleProvider>
  );
}
