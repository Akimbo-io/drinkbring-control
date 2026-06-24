import { Icons } from "@/components/ui/icons";
import { ModeBanner } from "@/components/ui/mode-badge";
import { NewArticleButton } from "@/components/blog/composer";
import { BlogQueue } from "@/components/blog/blog-queue";
import { CadenceRail } from "@/components/blog/cadence-rail";
import { AutonomousToggle } from "@/components/blog/autonomous-toggle";
import { getBlogPosts, getPublishedTimeline } from "@/lib/blog";
import { computeCadence } from "@/lib/blog-cadence";
import { isAutonomousBlogEnabled } from "@/lib/app-settings";
import { getCurrentProfile } from "@/lib/auth";

export const dynamic = "force-dynamic";

// The 5-step "how the blog works" footer row — same standard as before, laid
// out horizontally per the editorial target instead of a stacked disclosure.
const HOW_STEPS = [
  "Бриф",
  "Чернова",
  "Продуктови карти",
  "Преглед",
  "Публикуване",
];

export default async function BlogPage() {
  // Master switch for live publishing — read server-side so the UI can show
  // the mode BEFORE anyone clicks publish (never leak the env name to users).
  const publishLive = process.env.BLOG_PUBLISH_ENABLED === "true";
  const [posts, timeline, autonomousEnabled, profile] = await Promise.all([
    getBlogPosts(25),
    getPublishedTimeline(),
    isAutonomousBlogEnabled(),
    getCurrentProfile(),
  ]);
  const cadence = computeCadence(timeline, new Date());
  const isOwner = profile?.role === "owner" && profile.active === true;

  return (
    <div className="mx-auto w-full max-w-6xl">
      {/* Centered editorial masthead. The primary CTA sits top-right while the
          eyebrow/title/subtitle are centered, so it can't be PageHeader. */}
      <header className="relative pb-6">
        <div className="absolute right-0 top-0">
          <NewArticleButton />
        </div>
        <div className="mx-auto max-w-2xl pt-1 text-center sm:pt-0">
          <p className="text-[11px] uppercase tracking-[0.2em] text-brass">
            SEO Блог · Хартия
          </p>
          <h1 className="display mt-2 text-3xl font-medium leading-[1.1] text-cream sm:text-[34px]">
            Блог статии
          </h1>
          <p className="mx-auto mt-2.5 max-w-xl text-sm leading-relaxed text-cream-muted sm:text-[15px]">
            AI пише чернова по каталога, човек преглежда и публикува. Продуктите,
            цените и линковете идват само от реалния каталог.
          </p>
        </div>
        {/* Brass rule under the masthead. */}
        <div className="mt-6 border-t border-brass/40" />
      </header>

      {/* Autonomous mode toggle — sits above the work so its posture (off /
          simulation / live) is the first thing seen. */}
      <div className="mb-5">
        <AutonomousToggle
          initialEnabled={autonomousEnabled}
          publishLive={publishLive}
          canToggle={isOwner}
        />
      </div>

      {/* Training-mode warning stays unmissable, above the work. */}
      {!publishLive ? (
        <div className="mb-5">
          <ModeBanner live={false} />
        </div>
      ) : null}

      {/* The editorial body: full-width status toolbar, then the two-column
          grid (featured + card grid on the left, cadence rail on the right).
          BlogQueue owns the toolbar + left column and places `rail` on the
          right so the real per-status counts/search stay in one component. */}
      <BlogQueue
        posts={posts}
        publishLive={publishLive}
        totalPublished={cadence.totalPublished}
        rail={<CadenceRail cadence={cadence} />}
      />

      {/* Footer: brass rule, eyebrow, the 5-step numbered row. */}
      <footer className="mt-10 border-t border-brass/40 pt-8">
        <p className="text-center text-[11px] uppercase tracking-[0.2em] text-brass">
          Как работи блогът
        </p>
        <ol className="mt-5 flex flex-wrap items-start justify-center gap-x-8 gap-y-5 sm:gap-x-12">
          {HOW_STEPS.map((label, i) => (
            <li
              key={label}
              className="flex w-24 flex-col items-center gap-1.5 text-center"
            >
              <span className="display text-2xl font-medium text-oxblood-strong tabular-nums">
                {i + 1}
              </span>
              <span className="text-[11px] leading-snug text-cream-muted">
                {label}
              </span>
            </li>
          ))}
        </ol>
        <p className="sr-only">
          <Icons.shield aria-hidden /> Стандартът на блога: бриф, чернова по
          каталога, реални продуктови карти, човешки преглед, публикуване като
          неактивна статия в CloudCart.
        </p>
      </footer>
    </div>
  );
}
