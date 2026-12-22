import { defineConfig } from "astro/config";

// Base path can be set for sub-path hosting (e.g. GitHub Pages project sites):
//   SITE_URL=https://user.github.io BASE_PATH=/proofwright npm run build
const base = process.env.BASE_PATH || "/";
const site = process.env.SITE_URL || undefined;

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  build: { format: "directory", inlineStylesheets: "auto" },
  compressHTML: true,
  prefetch: { prefetchAll: true, defaultStrategy: "viewport" },
  devToolbar: { enabled: false },
  markdown: { syntaxHighlight: false },
});
