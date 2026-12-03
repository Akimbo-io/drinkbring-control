"use client";

/**
 * Студио — one place to MAKE a creative. A segmented toggle switches between the
 * two generators that share the same „pick a bottle → generate" spirit:
 *   · Видео      → the 9:16 reel pipeline (VideoStudio)
 *   · Публикация → the 1:1 static image post (PostComposer)
 * Both drop their output into the review queues (studio_jobs / social_posts),
 * so Социални stays the place you SHIP from. Generation used to be split across
 * /studio (video) and the /social header (image); this unifies it.
 *
 * When videos cannot be made (src/lib/studio-switch.ts) the screen opens on
 * Публикация and the Видео tab only keeps the finished clips.
 */
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { VideoStudio, type StudioProduct } from "@/components/studio/video-studio";
import { PostComposer } from "@/components/social/post-composer";

type Tab = "video" | "post";

const TABS: { id: Tab; label: string; sub: string; icon: keyof typeof Icons }[] = [
  { id: "video", label: "Видео", sub: "9:16 клип за Reels и TikTok", icon: "film" },
  { id: "post", label: "Публикация", sub: "1:1 снимка за Instagram и Facebook", icon: "image" },
];

export function StudioSurface({
  products,
  catalogTotal,
  jobsCount,
  recents,
  generateAvailable = true,
  liveMode = false,
}: {
  products: StudioProduct[];
  catalogTotal: number;
  jobsCount: number;
  recents: React.ReactNode;
  generateAvailable?: boolean;
  liveMode?: boolean;
}) {
  const [tab, setTab] = React.useState<Tab>(generateAvailable ? "video" : "post");

  return (
    <div className="space-y-8">
      {/* Mode switch — the two things you can make in Студио. */}
      <div
        role="tablist"
        aria-label="Какво да създам"
        className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface-2 p-1.5 sm:inline-grid sm:auto-cols-max sm:grid-flow-col"
      >
        {TABS.map((t) => {
          const Icon = Icons[t.icon];
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex items-center gap-3 rounded-xl px-4 py-2.5 text-left transition-colors cursor-pointer",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                active ? "bg-cream text-white shadow-sm" : "text-cream-muted hover:bg-surface-3 hover:text-cream",
              )}
            >
              <Icon className={cn("size-5 shrink-0", active ? "text-white" : "text-cream-faint")} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-tight">{t.label}</span>
                <span className={cn("block text-[11px] leading-tight", active ? "text-white/70" : "text-cream-faint")}>
                  {t.id === "video" && !generateAvailable ? "спряно, старите видеа са тук" : t.sub}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Only one flow is mounted at a time — each owns its own header + state. */}
      {tab === "video" && !generateAvailable ? (
        <div className="space-y-6">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-brass">Студио</p>
            <h1 className="display mt-1 text-3xl font-medium leading-[1.05] text-cream">Видео</h1>
            <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-cream-muted">
              Правенето на нови видеа е спряно за момента. Готовите видеа са тук. Ако имаш свое
              видео, качи го в{" "}
              <Link href="/social" className="font-semibold text-cream underline underline-offset-2">
                Социални
              </Link>
              .
            </p>
          </div>
          {recents}
        </div>
      ) : tab === "video" ? (
        <VideoStudio
          products={products}
          catalogTotal={catalogTotal}
          jobsCount={jobsCount}
          recents={recents}
          generateAvailable={generateAvailable}
          liveMode={liveMode}
        />
      ) : (
        <PostComposer live={liveMode} />
      )}
    </div>
  );
}
