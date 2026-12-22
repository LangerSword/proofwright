// Post-build: optional sitemap (only when SITE_URL is set), 404 check, and a manifest of pages.
import { existsSync, readdirSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, "..", "dist");
const SITE_URL = (process.env.SITE_URL || "").replace(/\/$/, "");
const BASE = process.env.BASE_PATH || "/";

if (!existsSync(DIST)) {
  console.error("postbuild: dist/ not found — run astro build first");
  process.exit(1);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(DIST);
const pages = files
  .filter((f) => f.endsWith("index.html") || f.endsWith("404.html"))
  .map((f) => "/" + relative(DIST, f).replace(/\\/g, "/"))
  .map((p) => p.replace(/index\.html$/, ""))
  .sort();

const prefix = BASE.replace(/\/$/, "");
if (SITE_URL) {
  const urls = pages
    .filter((p) => !p.endsWith("404.html"))
    .map((p) => "  <url><loc>" + SITE_URL + prefix + p + "</loc></url>")
    .join("\n");
  writeFileSync(join(DIST, "sitemap.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "\n</urlset>\n");
  let robots = existsSync(join(DIST, "robots.txt")) ? readFileSync(join(DIST, "robots.txt"), "utf8") : "User-agent: *\nAllow: /\n";
  if (!/Sitemap:/i.test(robots)) robots = robots.trimEnd() + "\nSitemap: " + SITE_URL + prefix + "/sitemap.xml\n";
  writeFileSync(join(DIST, "robots.txt"), robots);
  console.log("postbuild: sitemap.xml with " + pages.length + " pages for " + SITE_URL);
} else {
  console.log("postbuild: SITE_URL not set — sitemap skipped (set SITE_URL to emit one)");
}

// Security polish: every external link opens safely (rel=noopener noreferrer).
for (const f of files.filter((p) => p.endsWith(".html"))) {
  let html = readFileSync(f, "utf8");
  const next = html.replace(/<a\b([^>]*?)\bhref="(https?:\/\/[^"]+)"([^>]*)>/g, (m, pre, href, post) => {
    if (/rel=/.test(m)) return m.replace(/rel="([^"]*)"/, (_x, rel) => `rel="${[...new Set([...rel.split(/\s+/), "noopener", "noreferrer"])].join(" ")}"`);
    return `<a${pre}href="${href}"${post} rel="noopener noreferrer">`;
  });
  if (next !== html) writeFileSync(f, next);
}

const missing = ["404.html", "index.html", "bench/index.html", "receipts/index.html", "faq/index.html", "docs/index.html", "manifest.webmanifest", "og.png", "favicon.svg"].filter(  (f) => !existsSync(join(DIST, f)),
);
if (missing.length) {
  console.error("postbuild: missing expected files: " + missing.join(", "));
  process.exit(1);
}
console.log("postbuild: " + files.length + " files, " + pages.length + " pages → " + pages.join(", "));
