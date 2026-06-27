import { LocaleProvider } from "@/components/layout/locale-provider";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { getQueueCounts } from "@/lib/pulse-metrics";
import { isLiveMode } from "@/lib/app-settings";
import { getSupabaseServerClient } from "@/lib/supabase/server";

async function getUserEmail(): Promise<string | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    const supabase = await getSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.email ?? null;
  } catch {
    return null;
  }
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Cheap head-count queries + auth lookup + live-mode flag, in parallel.
  const [userEmail, queueCounts, liveMode] = await Promise.all([
    getUserEmail(),
    getQueueCounts(),
    isLiveMode(),
  ]);

  return (
    <LocaleProvider>
      {/* Skip link: visually off-screen until keyboard focus brings it in. */}
      <a
        href="#sadarzhanie"
        className="fixed left-4 top-4 z-[60] -translate-y-[200%] rounded-md border border-brass/40 bg-ink-2 px-4 py-2 text-sm text-cream shadow-lg transition-transform focus:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
      >
        Към съдържанието
      </a>
      <div className="studio-grid relative flex min-h-screen">
        <Sidebar counts={queueCounts} liveMode={liveMode} className="z-[1]" />
        <div className="relative z-[1] flex flex-1 flex-col min-w-0">
          <Topbar userEmail={userEmail} counts={queueCounts} liveMode={liveMode} />
          <main
            id="sadarzhanie"
            tabIndex={-1}
            className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 focus:outline-none"
          >
            <div className="mx-auto max-w-7xl space-y-8">{children}</div>
          </main>
        </div>
      </div>
    </LocaleProvider>
  );
}
