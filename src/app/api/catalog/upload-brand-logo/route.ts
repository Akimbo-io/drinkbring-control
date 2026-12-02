/**
 * POST /api/catalog/upload-brand-logo
 *
 * Receive the real logo of a product's brand (multipart `file`), store it once
 * per brand at `brand-logos/<brand-slug>.png`, and redraw THIS product's Марка
 * slide from it. Every later brand slide for the same brand picks the stored
 * logo up first (generateBrandSlide tier 0), so the team uploads it once.
 *
 * The brand is resolved from the product name exactly the way the brand slide
 * resolves it (resolveBrandLabel), so the key matches. Touches no CloudCart and
 * no paid image AI (only the cheap, cached brand-name extract).
 *
 * Body (multipart): file, name, sku?, productId?
 * Returns: { ok: true, brand, logoUrl, slideUrl } | { error }
 */
import { getAuthUser, unauthorized } from "@/lib/auth";
import {
  composeBrandSlide,
  LogoRefusedError,
  resolveBrandLabel,
  uploadBrandPng,
} from "@/lib/brand-logo";
import { brandLogoSlug } from "@/lib/brand-logo-key";
import {
  normalizeLogoToPng,
  storeBrandLogo,
  validateBrandLogoUpload,
} from "@/lib/brand-logo-upload";
import { catalogKeyBase } from "@/lib/catalog-images";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  if (!(await getAuthUser())) return unauthorized();

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ error: "Невалидни данни във формата." }, 400);
  }

  const file = fd.get("file");
  if (!(file instanceof File)) return json({ error: "Липсва файл (поле 'file')." }, 400);

  const bad = validateBrandLogoUpload({ mime: file.type, size: file.size });
  if (bad) return json(bad, 400);

  const name = String(fd.get("name") ?? "").trim();
  if (!name) return json({ error: "Липсва име на продукт." }, 400);
  const sku = ((fd.get("sku") as string) || "").trim() || null;
  const productIdRaw = (fd.get("productId") as string) || "";
  const productId = /^\d+$/.test(productIdRaw) ? Number(productIdRaw) : null;

  const { label } = await resolveBrandLabel(name);
  const slug = brandLogoSlug(label);
  if (!slug) return json({ error: "Не разпознах марката на този продукт, затова не знам под какво име да запазя логото." }, 400);

  let png: Buffer;
  try {
    png = await normalizeLogoToPng(Buffer.from(await file.arrayBuffer()), file.type);
  } catch {
    return json({ error: "Не успях да отворя файла като картинка. Пробвай с PNG или JPG." }, 400);
  }

  // Compose first: it doubles as the check that the logo can sit on the white
  // Марка plate, so a logo that would vanish is never stored for the brand.
  let slide: Buffer;
  try {
    slide = await composeBrandSlide(png, { trusted: true });
  } catch (e) {
    const reason = e instanceof LogoRefusedError ? e.reason : null;
    const msg =
      reason === "light-on-transparent"
        ? "Логото е светло на прозрачен фон и няма да се вижда на белия фон на слайда. Качи версията за светъл фон (тъмно лого)."
        : reason === "empty"
          ? "Във файла няма лого, само еднакъв фон."
          : "Не успях да подредя логото на слайда. Пробвай с друг файл.";
    return json({ error: msg }, 400);
  }

  const stored = await storeBrandLogo(slug, png);
  if ("error" in stored) return json({ error: `Логото не се запази: ${stored.error}` }, 502);

  const slideRes = await uploadBrandPng(slide, `${catalogKeyBase({ name, sku }, productId)}-brand`);
  if ("error" in slideRes) {
    return json({ error: `Логото е запазено, но слайдът „Марка" не се обнови: ${slideRes.error}` }, 502);
  }

  return json({ ok: true, brand: label, logoUrl: stored.url, slideUrl: slideRes.url });
}
