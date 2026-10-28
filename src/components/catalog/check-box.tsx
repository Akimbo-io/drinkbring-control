"use client";

/**
 * Custom tri-state checkbox (.ck) from the 02 · Таблица mockup: oxblood fill +
 * check, mixed = dash. A real button with role="checkbox"; the invisible
 * `before:` inset grows the hit area to ~42px without changing the 18px look.
 * Shared by the catalog table and the sheet-review ledger.
 */
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

export function CheckBox({
  state,
  onChange,
  label,
  disabled,
}: {
  state: "checked" | "mixed" | "empty";
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
      aria-label={label}
      onClick={onChange}
      disabled={disabled}
      className={cn(
        "relative grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-[5px] border-[1.5px] transition-colors before:absolute before:-inset-3 before:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-1",
        "disabled:cursor-default disabled:opacity-40",
        state === "empty"
          ? "border-line-strong bg-surface-2 hover:border-cream-faint"
          : "border-brass bg-brass text-white",
      )}
    >
      {state === "checked" ? (
        <Icons.check className="size-3" strokeWidth={3} />
      ) : state === "mixed" ? (
        <span className="h-0.5 w-2 rounded-full bg-white" />
      ) : null}
    </button>
  );
}
