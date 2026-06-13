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
        setAuthError("Грешен имейл или парола. Опитай отново.");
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
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="email">Имейл</Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          placeholder="frina@drinkbring.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Парола</Label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          required
        />
      </div>

      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? <Icons.loader className="animate-spin" /> : null}
        Влез
      </Button>

      {authError ? (
        <p role="alert" className="text-sm text-danger text-center">
          {authError}
        </p>
      ) : null}

      {!supabaseConfigured ? (
        <p className="text-xs text-danger text-center">
          Supabase Auth не е конфигуриран на този сървър.
        </p>
      ) : null}
    </form>
  );
}
