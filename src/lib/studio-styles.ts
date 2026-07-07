/**
 * The Video Studio render styles — shared by the client picker
 * (components/studio/style-chooser.tsx) and the generate route, which
 * validates the id and forwards it to the pipeline as `--style`.
 *
 * The actual render behaviour of each style (image-prompt grade + story
 * structure) lives in tools/content-studio/pipeline/styles.json; the ids here
 * must match its keys. `preview` images are real pipeline-grade frames made by
 * scripts/gen-style-previews.mjs from those exact style suffixes.
 */

export type StudioStyle = {
  id: string;
  label: string;
  description: string;
  /** Real generated preview frame for the 9:16 tile. */
  preview: string;
  /** Tailwind gradient for the tile while the preview loads / if it 404s. */
  tile: string;
};

export const STUDIO_STYLES: StudioStyle[] = [
  {
    id: "story",
    label: "История на марката",
    description: "Истинската история на марката, като късометражен филм.",
    preview: "/studio/styles/story.jpg",
    tile: "bg-[linear-gradient(160deg,#3a2f1c,#1a130a)]",
  },
  {
    id: "drops",
    label: "Капки и лед",
    description: "Едри кадри: запотено стъкло, лед и наливане.",
    preview: "/studio/styles/drops.jpg",
    tile: "bg-[radial-gradient(120%_80%_at_30%_20%,#6c4a4a,#241814)]",
  },
  {
    id: "min",
    label: "Минимал",
    description: "Чист фон, много въздух, фокус върху бутилката.",
    preview: "/studio/styles/min.jpg",
    tile: "bg-[linear-gradient(165deg,#3a352e,#191512)]",
  },
  {
    id: "cocktail",
    label: "Коктейл рецепта",
    description: "Кратки стъпки за коктейл с продукта, стъпка по стъпка.",
    preview: "/studio/styles/cocktail.jpg",
    tile: "bg-[radial-gradient(120%_90%_at_70%_30%,#5a3a2a,#1c1410)]",
  },
];

/** Server-side default: the flagship story treatment, used when no/invalid style is sent. */
export const DEFAULT_STYLE_ID = "story";

export function isStudioStyleId(id: unknown): id is string {
  return typeof id === "string" && STUDIO_STYLES.some((s) => s.id === id);
}
