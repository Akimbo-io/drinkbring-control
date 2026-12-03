/**
 * Can new videos be made here? One place for the screen and the endpoint.
 *
 * Videos are rendered outside Vercel (Python + ffmpeg), by a render worker. That
 * worker has not run since July 2026 and its address is still in the settings, so
 * the address alone proves nothing. When a worker runs again: set the two STUDIO_*
 * settings, then make this true.
 */
const RENDER_WORKER_RUNNING: boolean = false;

/** Address of the render worker, or null when none is running. */
export function renderWorkerUrl(): string | null {
  if (!RENDER_WORKER_RUNNING) return null;
  return process.env.STUDIO_WORKER_URL?.replace(/\/$/, "") || null;
}

/** On a person's own computer the pipeline runs locally (tools/content-studio). */
export function canMakeVideos(): boolean {
  return !process.env.VERCEL || renderWorkerUrl() !== null;
}
