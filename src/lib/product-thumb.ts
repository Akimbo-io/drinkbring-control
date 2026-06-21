/**
 * Shared product-thumbnail helpers.
 *
 * A small colored chip with two-letter initials, used wherever a product needs
 * a recognizable avatar without a real image (catalog table, competitor rows,
 * studio bottle picker). Both helpers are deterministic and purely cosmetic —
 * no fabricated data, the same product always gets the same chip.
 *
 * Extracted from push-panel so every surface renders identical thumbnails.
 */

/** Two-letter initials for a product thumbnail, from the product name. */
export function productInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "··";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * Deterministic muted tint for a thumbnail, derived from the name so a product
 * always gets the same swatch. Returns an `hsl()` string meant to sit behind
 * light initials. Purely cosmetic.
 */
export function productTint(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 28% 32%)`;
}
