import { LoginForm } from "./login-form";

/** Faint, oversized bottle silhouette used purely as showcase decoration. */
function BottleSilhouette({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={0.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d="M10 2h4v3l1 2v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V7l1-2Z" />
      <path d="M9 11h6" />
    </svg>
  );
}

export default function LoginPage() {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* ===================== LEFT · витрина ===================== */}
      <section
        aria-label="DrinkBring Control"
        className="relative flex shrink-0 flex-col justify-between overflow-hidden px-7 py-8 text-surface md:w-[58%] md:px-14 md:py-14"
        style={{
          background:
            "linear-gradient(168deg, hsl(14 24% 13%) 0%, hsl(14 22% 18%) 52%, hsl(14 28% 12%) 100%)",
        }}
      >
        {/* soft gold + oxblood radial glows */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(640px 480px at 78% 18%, hsl(40 50% 47% / 0.22), transparent 62%), radial-gradient(560px 540px at 24% 104%, hsl(0 49% 35% / 0.42), transparent 60%)",
          }}
        />

        {/* huge faint bottle silhouettes */}
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden text-gold">
          <BottleSilhouette className="absolute -right-10 -top-16 h-[540px] w-[360px] rotate-[8deg] opacity-[0.07]" />
          <BottleSilhouette className="absolute -bottom-36 right-40 hidden h-[460px] w-[300px] -rotate-6 opacity-[0.05] md:block" />
          <BottleSilhouette className="absolute left-[34%] top-[18%] hidden h-[320px] w-[200px] rotate-3 opacity-[0.035] md:block" />
        </div>

        {/* brand lockup */}
        <div className="relative z-10 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/drinkbring-logo.png"
            alt="DrinkBring"
            width={56}
            height={56}
            className="size-14 shrink-0 rounded-full ring-1 ring-surface/15 shadow-[0_8px_24px_-10px_hsl(0_0%_0%/0.6)]"
          />
          <div className="leading-none">
            <div className="display text-lg font-semibold text-surface">DrinkBring</div>
            <div className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.24em] text-surface/55">
              Control
            </div>
          </div>
        </div>

        {/* editorial headline */}
        <div className="relative z-10 max-w-xl">
          <div className="brass-rule mb-6 w-32 md:w-36" />
          <h1 className="display text-3xl font-medium leading-[1.1] tracking-tight text-surface md:text-5xl">
            Командният център за твоя магазин.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-surface/85 md:mt-5 md:text-[17px]">
            Цени, каталог и съдържание, под един покрив.
          </p>
        </div>

        {/* trust row · only honest, non-fabricated statements */}
        <div className="relative z-10 hidden flex-wrap items-center gap-3 text-xs text-surface/60 md:flex">
          <span className="inline-flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-success" aria-hidden />
            сесия защитена
          </span>
          <span className="text-surface/40" aria-hidden>
            ·
          </span>
          <span>по график всеки ден</span>
          <span className="text-surface/40" aria-hidden>
            ·
          </span>
          <span>drinkbring.com</span>
        </div>
      </section>

      {/* ===================== RIGHT · форма ===================== */}
      <div
        className="flex flex-1 items-center justify-center bg-ink px-5 py-8 sm:px-10"
        style={{
          background:
            "radial-gradient(900px 560px at 60% -10%, hsl(14 22% 11%), transparent 70%), hsl(14 24% 9%)",
        }}
      >
        <LoginForm />
      </div>
    </div>
  );
}
