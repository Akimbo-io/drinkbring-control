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
  },
};

export default nextConfig;
