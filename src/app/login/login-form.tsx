"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icons } from "@/components/ui/icons";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [showPassword, setShowPassword] = React.useState(false);

  const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabaseConfigured) {
      toast.error("Входът не е конфигуриран", {
        description: "Supabase Auth не е настроен на този сървър.",
      });
      return;
    }
    setLoading(true);
    setAuthError(null);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        // A deactivated member (auth account banned via members.ts) fails here
        // with a "banned" error — tell them it's deactivated, not "wrong password".
        const deactivated = /banned/i.test(error.message ?? "");
        setAuthError(
          deactivated
            ? "Този акаунт е деактивиран. Свържи се със собственика на профила."
            : "Грешен имейл или парола. Опитай отново.",
        );
        return;
      }
      // Record the sign-in for the Дневник (best-effort — never blocks login).
      void fetch("/api/activity/login", { method: "POST" }).catch(() => {});
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="login-title"
      className="relative w-full max-w-[392px] rounded-xl border border-line bg-surface-2 p-7 shadow-[0_24px_60px_-24px_hsl(0_0%_0%/0.6)] sm:p-9"
    >
      {/* subtle gold hairline at the top edge */}
      <span
        aria-hidden
        className="absolute inset-x-6 top-0 h-0.5 rounded-full"
        style={{
          background:
            "linear-gradient(90deg, transparent, hsl(40 50% 47% / 0.7) 50%, transparent)",
        }}
      />

      <h2 id="login-title" className="display text-2xl font-semibold tracking-tight text-cream">
        Вход
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-cream-muted">
        Влез в командния център.
      </p>

      <div className="mt-6 space-y-2">
        <Label htmlFor="email">Имейл</Label>
        <div className="relative">
          <Icons.mail
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
          />
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="frina@drinkbring.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="pl-9"
          />
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <Label htmlFor="password">Парола</Label>
        <div className="relative">
          <Icons.shield
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
          />
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
            className="pl-9 pr-10"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Скрий паролата" : "Покажи паролата"}
            aria-pressed={showPassword}
            className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center justify-center rounded-md p-2.5 text-cream-faint transition-colors hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          >
            {showPassword ? (
              <Icons.eyeOff className="size-4" />
            ) : (
              <Icons.eye className="size-4" />
            )}
          </button>
        </div>
      </div>

      <Button type="submit" size="lg" className="mt-6 w-full" disabled={loading}>
        {loading ? <Icons.loader className="animate-spin" /> : null}
        Влез
        {loading ? null : <Icons.arrowRight />}
      </Button>

      {authError ? (
        <p role="alert" className="mt-3 text-center text-sm text-danger">
          {authError}
        </p>
      ) : null}

      {!supabaseConfigured ? (
        <p className="mt-3 text-center text-xs text-danger">
          Supabase Auth не е конфигуриран на този сървър.
        </p>
      ) : null}

      <div className="mt-6 flex items-center gap-2 text-[11.5px] font-medium text-cream-faint">
        <Icons.shield aria-hidden className="size-3.5" />
        Защитен достъп само за екипа на DrinkBring.
      </div>
    </form>
  );
}
