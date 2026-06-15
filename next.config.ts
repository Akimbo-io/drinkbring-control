import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
