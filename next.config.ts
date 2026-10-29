import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next 16 blocks cross-origin requests to dev-only assets/endpoints. When reaching
  // the dev server through a Cloudflare quick tunnel (random *.trycloudflare.com host),
  // whitelist that origin so HMR and dev endpoints work from another machine.
  allowedDevOrigins: ["*.trycloudflare.com"],
  // @napi-rs/canvas is a native addon — don't bundle it, require() it at runtime.
  serverExternalPackages: ["@napi-rs/canvas"],
  // The blog image route composites covers at runtime with @napi-rs/canvas, reading
  // the bundled font and logo via fs. Next's tracer can't see those reads statically,
  // so include them explicitly or they'd be missing from the serverless function.
  outputFileTracingIncludes: {
    "/api/blog/**": ["./src/assets/fonts/**", "./public/brand/**"],
    // The social post/ad compositor (social-offer-image.ts) bakes the Unbounded
    // brand font and stamps the circular DrinkBring badge (public/brand), both
    // read via fs at runtime. The tracer can't see those reads, so include them
    // or generated ads lose the brand font + badge on Vercel.
    "/api/social/**": ["./src/assets/fonts/**", "./public/brand/**"],
    // The catalog slide-1 compositor (reflection.ts) stamps the circular
    // DrinkBring badge, reading public/brand/drinkbring-logo.png via fs. The
    // tracer can't see that runtime read, so include it or the badge silently
    // drops from generated product slides on Vercel.
    "/api/catalog/**": ["./public/brand/**"],
    // The Claude connector (/api/mcp) runs the same catalog-image and blog
    // routes in-process, so it needs the same runtime font + badge files.
    "/api/mcp/**": ["./src/assets/fonts/**", "./public/brand/**"],
  },
  // The Content Studio video pipeline (Python + ffmpeg under tools/content-studio,
  // ~276MB of assets) is local-only — it can't run on Vercel serverless. Keep it
  // out of the /api/studio function bundle so it stays under Vercel's 300MB cap.
  outputFileTracingExcludes: {
    "/api/studio/**": ["./tools/content-studio/**"],
  },
};

export default nextConfig;
