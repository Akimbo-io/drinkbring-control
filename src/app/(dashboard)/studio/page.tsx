import { PageHeader } from "@/components/ui/sectiontitle";
import { VideoStudio, type StudioProduct } from "@/components/studio/video-studio";
import { getProducts } from "@/lib/products";

// The one creative generated so far is preloaded; clicking "Генерирай видео"
// on these products runs the pipeline animation and reveals it.
const PRELOADED_VIDEO = "/studio/yoichi-taketsuru.mp4";

const JP_RE = /японск|taketsuru|yoichi|akashi|enso|nikka|hibiki|suntory|toki|hakushu|japanese|саке|sake/i;

export default async function StudioPage() {
  const { rows } = await getProducts({ limit: 500 });

  const japanese = rows.filter(
    (p) => JP_RE.test(p.category ?? "") || JP_RE.test(p.name),
  );
  const list = (japanese.length ? japanese : rows).slice(0, 9);

  // Put a real whisky story product first if present.
  list.sort((a, b) => {
    const aw = /taketsuru|yoichi/i.test(a.name) ? 0 : 1;
    const bw = /taketsuru|yoichi/i.test(b.name) ? 0 : 1;
    return aw - bw;
  });

  const products: StudioProduct[] = list.map((p) => ({
    sku: p.sku,
    name: p.name,
    category: p.category,
    price: p.price,
    currency: p.currency,
    image: p.image,
    videoUrl: PRELOADED_VIDEO,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Видео студио"
        title="Генерирай видео за продукт"
        description="Избери продукт и създай разказно видео с глас, музика и субтитри на български. Готовите клипове са вертикални 9:16, готови за Reels, TikTok и Stories."
      />
      <VideoStudio products={products} />
    </div>
  );
}
