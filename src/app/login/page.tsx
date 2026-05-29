import { LoginForm } from "./login-form";
import { BrandMark } from "@/components/layout/brand-mark";

const CHANNELS = ["Каталог", "Конкуренти", "Социални", "Експорт", "Поща"];

export default function LoginPage() {
  return (
    <div className="min-h-screen flex">
      {/* Left: editorial panel */}
      <div className="hidden lg:flex flex-1 relative overflow-hidden border-r border-line">
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(900px 500px at 30% 20%, hsl(220 70% 92% / 0.95), transparent 65%), radial-gradient(700px 400px at 75% 80%, hsl(38 60% 92% / 0.65), transparent 60%), hsl(220 30% 96%)",
          }}
        />
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <BrandMark />
          <div className="space-y-7 max-w-lg">
            <div className="brass-rule" />
            <p className="display text-4xl text-cream leading-[1.15]">
              Командният център за бутилирана прецизност.
            </p>
            <p className="text-cream-muted text-base leading-relaxed">
              От качване на каталог през следене на конкуренция до експортни
              сделки. Всичко с един екран и един екип.
            </p>
            <ul className="flex flex-wrap gap-2 pt-2">
              {CHANNELS.map((label) => (
                <li
                  key={label}
                  className="inline-flex items-center rounded-full border border-line bg-ink/40 px-3 py-1 text-[11px] uppercase tracking-[0.14em] text-cream-muted"
                >
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-cream-faint">
            <span className="size-1.5 rounded-full bg-success" aria-hidden />
            <span>сесия защитена</span>
            <span className="text-cream-faint/60">·</span>
            <span>drinkbring.com</span>
          </div>
        </div>
      </div>

      {/* Right: form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-8">
          <div className="lg:hidden">
            <BrandMark />
          </div>
          <div className="space-y-2">
            <h1 className="display text-3xl text-cream">
              Влез в командния център
            </h1>
            <p className="text-sm text-cream-faint">
              Само за екипа на DrinkBring.com.
            </p>
          </div>
          <LoginForm />
          <p className="text-xs text-cream-faint leading-relaxed">
            Защитен достъп, ограничен с RLS политики и токен с кратък живот.
          </p>
        </div>
      </div>
    </div>
  );
}
