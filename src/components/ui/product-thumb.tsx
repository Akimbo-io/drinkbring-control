"use client";

/**
 * Product thumbnail: the real catalog photo when we have one, falling back to a
 * deterministic colored-initials chip when there is no image OR the image fails
 * to load. Keeps the row layout stable (fixed square) either way.
 */
import * as React from "react";
import { productInitials, productTint } from "@/lib/product-thumb";

export function ProductThumb({
  name,
  image,
  size = 34,
  className = "",
}: {
  name: string;
  image?: string | null;
  /** Square side in px (matches the row design; default 34). */
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  const dim = { width: size, height: size } as const;

  if (image && !failed) {
    return (
      // Plain <img>: the src is an external CloudCart/CDN URL and there is no
      // images.remotePatterns whitelist, so next/image is intentionally avoided.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={image}
        alt=""
        aria-hidden
        loading="lazy"
        onError={() => setFailed(true)}
        style={dim}
        className={`shrink-0 rounded-lg border border-line/60 bg-white object-contain ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden
      style={{ ...dim, background: productTint(name) }}
      className={`grid shrink-0 place-items-center rounded-lg text-[12px] font-semibold text-white ${className}`}
    >
      {productInitials(name)}
    </span>
  );
}
