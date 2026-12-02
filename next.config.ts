import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    authInterrupts: true,
    // photo/scan uploads go through server actions: 8 MB files + multipart overhead
    serverActions: { bodySizeLimit: "9mb" },
  },
  images: { unoptimized: true },
  // fontkit (glyph coverage for printed text, src/pdf/glyphs.ts) stays a plain Node require, like
  // @react-pdf/renderer which Next already externalizes and which depends on it
  serverExternalPackages: ["fontkit"],
  // PDF fonts are read with fs at runtime (src/pdf/fonts.ts): copy them into the standalone output
  // for every route that renders a PDF (receipt/labels routes, and the job page's email action).
  outputFileTracingIncludes: {
    "/api/jobs/**": ["./assets/fonts/**/*"],
    "/pratiche/**": ["./assets/fonts/**/*"],
    "/impostazioni/**": ["./assets/fonts/**/*"], // conditions PDF preview
  },
  async headers() {
    return [
      {
        // customer status page: the token in the URL must not leak via Referer, nor be indexed
        source: "/s/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // remote signature page: same rules (the token in the URL is the access)
        source: "/firma/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
