import Link from "next/link";
import { productWindowNote } from "@/lib/product-window";

/**
 * One-line note under product counts: the bots only process recent products
 * (src/lib/product-window.ts). Links to the owner setting in Настройки.
 */
export function ProductWindowNote({ months }: { months: number }) {
  return (
    <p className="-mt-1 text-[11px] text-cream-faint">
      {productWindowNote(months)}{" "}
      <Link
        href="/settings#bots"
        className="-my-2 inline-flex items-center py-2 underline hover:text-brass"
      >
        Промени
      </Link>
    </p>
  );
}
