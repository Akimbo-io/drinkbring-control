"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Icons } from "@/components/ui/icons";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { useLocale } from "./locale-provider";
import { cn } from "@/lib/cn";

type AuthUserLite = {
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
} | null;

export function AccountMenu({ userEmail }: { userEmail?: string | null }) {
  const router = useRouter();
  const { t } = useLocale();
  const [isOwner, setIsOwner] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);

  const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

  React.useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    getSupabaseBrowserClient()
      .auth.getUser()
      .then(({ data }: { data: { user: AuthUserLite } }) => {
        if (cancelled) return;
        const role =
          data.user?.user_metadata?.role ?? data.user?.app_metadata?.role;
        setIsOwner(typeof role === "string" && role.toLowerCase() === "owner");
      })
      .catch(() => {
        /* остава "Екип" */
      });
    return () => {
      cancelled = true;
    };
  }, [supabaseConfigured]);

  const roleLabel = isOwner ? t("account.role.owner") : t("account.role.team");

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (supabaseConfigured) {
        await getSupabaseBrowserClient().auth.signOut();
      }
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="Профил"
          className={cn(
            "flex items-center gap-3 rounded-md px-2 py-1.5 cursor-pointer",
            "transition-colors duration-150 hover:bg-surface-2",
            "data-[state=open]:bg-surface-2",
          )}
        >
          <div className="size-8 rounded-full bg-gradient-to-br from-brass to-brass-strong grid place-items-center text-ink text-xs font-semibold">
            {userEmail?.slice(0, 1).toUpperCase() ?? "D"}
          </div>
          <div className="hidden sm:block leading-tight text-left">
            <div className="text-sm text-cream max-w-[140px] md:max-w-[200px] lg:max-w-[240px] truncate">
              {userEmail ?? "Екип на DrinkBring"}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-brass">
              {roleLabel}
            </div>
          </div>
          <Icons.chevronDown
            aria-hidden
            className="hidden sm:block size-3.5 text-cream-faint"
          />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className={cn(
            "z-50 min-w-[220px] rounded-md border border-line bg-surface p-1 shadow-lg",
          )}
        >
          <div className="px-3 py-2">
            <div className="text-sm text-cream truncate">
              {userEmail ?? "Екип на DrinkBring"}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-brass">
              {roleLabel}
            </div>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item
            disabled={signingOut}
            onSelect={(e) => {
              e.preventDefault();
              void handleSignOut();
            }}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm cursor-pointer",
              "text-cream-muted outline-none",
              "data-[highlighted]:bg-surface-2 data-[highlighted]:text-cream",
              "data-[disabled]:opacity-50 data-[disabled]:pointer-events-none",
            )}
          >
            {signingOut ? (
              <Icons.loader className="size-4 animate-spin" />
            ) : (
              <Icons.logout className="size-4" />
            )}
            {t("auth.signout")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
