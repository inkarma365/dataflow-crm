import { randomUUID } from "node:crypto";
import { createSerwistRoute } from "@serwist/turbopack";

// Builds src/app/sw.ts with esbuild and serves it at /serwist/sw.js (+ source map). The route is
// force-static: the bundle (with the precache manifest injected) is generated during `next build`
// and served from the build output, so nothing here runs in production.
//
// The offline page is precached with a per-build revision: its HTML references this build's
// hashed chunks, so every build must refetch it (a stale copy would point at deleted files).
const revision = randomUUID();

export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  additionalPrecacheEntries: [{ url: "/~offline", revision }],
  swSrc: "src/app/sw.ts",
  // iOS launch screens (~350 KB): iOS fetches them once at "Aggiungi a Home"; precaching them
  // would download all ten on every install of the service worker
  globIgnores: ["public/splash/**"],
  // Native esbuild (devDependency), used only while building: the output is a plain JS file and
  // nothing esbuild-related is loaded by the production server. esbuild-wasm is not an option on
  // Windows: its CLI wipes the environment (SystemRoot included) and Node's OpenSSL then fails with
  // "entropy source strength too weak".
  useNativeEsbuild: true,
});
