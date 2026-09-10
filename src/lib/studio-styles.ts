/**
 * The Video Studio render styles. The generate route validates the id and
 * forwards it to the pipeline as `--style`. The UI offers the styles listed in
 * STUDIO_STYLES_ENABLED (the vetted "story" flagship and the fast "fresh" social
 * cut); the other entries remain valid ids the route accepts and are kept for
 * the inline preview frame + easy re-enablement later.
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
    id: "fresh",
    label: "Свежо",
    description: "Кратко и бързо: бутилката от първата секунда, надписи, музика, без глас.",
    preview: "/studio/styles/fresh.jpg",
    tile: "bg-[linear-gradient(150deg,#0b1f3a,#f05423)]",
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

/** The styles the picker shows. The rest stay renderable by id. */
export const STUDIO_STYLES_ENABLED = ["story", "fresh"] as const;

/** A style that runs without a narrator: captions carry the words. */
export function isCaptionOnlyStyle(id: string): boolean {
  return id === "fresh";
}

export function isStudioStyleId(id: unknown): id is string {
  return typeof id === "string" && STUDIO_STYLES.some((s) => s.id === id);
}

/**
 * Target video length (seconds). This is a REAL input now: it flows UI -> generate
 * route -> render worker -> pipeline, where it sizes the narration word budget and
 * the beat count so the clip actually runs about this long. (It used to only nudge
 * the beat count, so every clip came out ~1 min regardless.) Shared by the picker
 * and the route so the beat mapping never drifts.
 */
export type StudioDuration = 15 | 30 | 60;
export const STUDIO_DURATIONS: StudioDuration[] = [15, 30, 60];
export const DEFAULT_DURATION: StudioDuration = 60;

export function isStudioDuration(d: unknown): d is StudioDuration {
  return d === 15 || d === 30 || d === 60;
}

/** More seconds -> more story beats (each beat is one kie image + one VO line).
 *  The narrator-less "fresh" cut runs on fast fixed-length beats instead
 *  (~2.5 s each), capped at the pipeline's 12-scene ceiling. */
export function beatsForDuration(d: StudioDuration, styleId: string = DEFAULT_STYLE_ID): number {
  if (isCaptionOnlyStyle(styleId)) return d === 15 ? 6 : d === 30 ? 10 : 12;
  return d === 15 ? 3 : d === 30 ? 5 : 8;
}
