/**
 * Streaming fallback for every dashboard screen.
 *
 * Dashboard pages are dynamic (auth cookies) and each awaits several Supabase
 * reads before it can render. Without a loading boundary the App Router keeps
 * the PREVIOUS screen on-screen, frozen, until those reads finish, then swaps
 * the whole page in at once — which reads as "laggy" even on a fast request.
 *
 * This boundary sits just below the persistent shell (sidebar + topbar stay
 * put), so a click paints this skeleton instantly and the real content streams
 * in behind it. One file here covers navigation to any page under (dashboard);
 * add a route-local loading.tsx only if a specific screen wants a tailored shape.
 */
function Block({ className = "" }: { className?: string }) {
  return (
    <div
      className={`rounded-md bg-surface-2 motion-safe:animate-pulse ${className}`}
    />
  );
}

export default function DashboardLoading() {
  return (
    <div aria-busy="true" aria-label="Зарежда се">
      {/* Header: kicker + title + subtitle */}
      <div className="space-y-3">
        <Block className="h-3 w-24" />
        <Block className="h-8 w-64 max-w-full" />
        <Block className="h-4 w-80 max-w-full" />
      </div>

      {/* Metric strip — four tiles, matching the common dashboard header shape */}
      <div className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2 bg-surface px-4 py-4">
            <Block className="mx-auto h-6 w-14" />
            <Block className="mx-auto h-2.5 w-16" />
          </div>
        ))}
      </div>

      {/* Content rows */}
      <div className="mt-8 space-y-2.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3.5 rounded-xl border border-line bg-surface px-4 py-3.5"
          >
            <Block className="size-9 shrink-0 rounded-lg" />
            <div className="flex-1 space-y-2">
              <Block className="h-3.5 w-1/3" />
              <Block className="h-3 w-2/3" />
            </div>
            <Block className="h-5 w-12 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
