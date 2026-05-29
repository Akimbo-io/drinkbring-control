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
  const [magicSent, setMagicSent] = React.useState(false);

  const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

  async function handlePassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (!supabaseConfigured) {
        // Demo bypass — set cookie and route in
        document.cookie = `dl_demo=1; path=/; max-age=${60 * 60 * 8}`;
        document.cookie = `dl_demo_email=${encodeURIComponent(email || "frina@drinkbring.com")}; path=/; max-age=${60 * 60 * 8}`;
        toast.success("Демо режим", {
          description: "Влизате без Supabase. Идеално за тазвечершния преглед.",
        });
        router.push("/");
        router.refresh();
        return;
      }
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        toast.error("Не успях да те вкарам", { description: error.message });
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  async function handleMagic() {
    if (!email) {
      toast.error("Имейл липсва");
      return;
    }
    setLoading(true);
    try {
      if (!supabaseConfigured) {
        toast.message("Magic link не е свързан", {
          description: 'Натисни „Влез" с произволна парола, режимът е демо.',
        });
        return;
      }
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithOtp({ email });
      if (error) {
        toast.error("Не успях", { description: error.message });
        return;
      }
      setMagicSent(true);
      toast.success("Изпратих линка", { description: `Провери ${email}` });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handlePassword} className="space-y-5">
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
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Парола</Label>
          <button
            type="button"
            onClick={handleMagic}
            className="text-[11px] uppercase tracking-wider text-brass hover:text-brass-glow cursor-pointer"
          >
            Magic link
          </button>
        </div>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
        />
      </div>

      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? <Icons.loader className="animate-spin" /> : null}
        Влез
      </Button>

      {magicSent ? (
        <p className="text-xs text-success text-center">
          Magic link изпратен. Провери си пощата.
        </p>
      ) : null}
    </form>
  );
}
