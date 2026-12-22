# Site validation record (v3 — Astro multi-page, clean URLs, PPI art)

Run on 22 Dec 2026 against `site-next/` (built into `dist/`). Commands reproducible from `site/`.

## Build

```
npm run build
→ sync-docs: 10 docs → src/content/docs
→ astro build: 16 pages, 59 files, dist = 1.4 MB (2 woff2 fonts 126 KB, 31 1-bit art PNGs 349 KB,
  CSS 27 KB, JS 2.4 KB + small inline module, OG 292 KB)
→ postbuild: 16 pages, sitemap skipped (SITE_URL unset), expected files present
```

## 1. Static validator — `python3 validate.py` → **67 / 67 pass**

Covers: all 16 pages exist; per-page doctype/lang/title/h1 count/heading order/tag balance/unique
ids/one `main`/skip link first; meta description+viewport+theme-color, canonical, manifest link,
OG/Twitter tags on every page; **clean URLs** (no `.html` in any href, no internal `.md`, no `#`
links besides the skip link, no external links on marketing pages); 404 noindex + visible 404;
every internal link resolves (incl. srcset candidates); every img has width/height/alt; 8 responsive
srcset images; 6 feature art families × 4 widths + banner × 5 + dial × 2; **every art PNG is a
1-bit palette PNG** (IHDR bit depth 1, colour type 3), art payload 349 KB; exactly 2 bundled woff2
(latin Oswald + Mona Sans), 2 `@font-face` with `font-display:swap`, Mona width axis 75–125 %,
display face preloaded once with `crossorigin` on every page, tabular-nums present, no inline
@font-face; critical tokens inlined on every page + 23 contrast pairs ≥ AA/AAA (min 4.69), 3 radius
values, 3 role tokens; reduced-motion + focus-visible rules; bench radios labelled + fieldset +
role=status/aria-live + type=button; FAQ 6 details/summary; 10 docs pages with sidebar+prose, no
raw internal `.md` links, external citations carry rel=noopener, docs hub has 10 cards; 9 real
claims (headline, 367, 284, 33.6 s, mutants, unit id, PR #101, 109) + bench verdict copy shipped;
content slots + artifact markers; no Hermes brand copy on marketing pages; favicons, touch icon,
PWA icons, OG 1200×630, manifest (standalone, theme #0000f2, 4 icons), robots allows; no eval;
tiny JS bundle; dist < 2 MB; home HTML < 40 KB; CSS < 45 KB; no source maps.

Machine-readable: `validation-report.json`.

## 2. Browser E2E — `e2e_check.py` → **63 / 63 pass**

Serves `dist/` from a local `http.server` on an ephemeral port and drives headless Chromium.

| Area | Checks | Result |
|---|---|---|
| Routes (10) | `/`, `/bench/`, `/receipts/`, `/faq/`, `/docs/`, `/docs/readme/`, `/docs/prd/`, `/docs/verification-report/`, `/docs/morning-report-sample/`, `/docs/hermes-teardown/`: 200, single h1 with expected text, clean URL, both variable fonts loaded, no horizontal overflow | pass |
| Errors | zero console/page errors across every route | pass |
| Home typography | h1 computed = `"Oswald Variable"` 120 px 200; preload href = hashed Oswald latin; hero window peeks at the fold (y ≈ 698–1218); header transparent+white at top → solid paper after scroll | pass |
| Skip link | first Tab → `.skip`; Enter focuses `#main`; URL unchanged (no `#main` in the address bar) | pass |
| Navigation | clicking nav → `/bench/`, `/docs/` (clean URLs, correct h1); header sticky paper on paper pages; mobile menu click → `/faq/` and closes | pass |
| Features | row-1 image tops aligned; h3 heights equal; all 6 imgs have srcset + width/height + alt and decode; dial is a responsive srcset image | pass |
| Bench | baseline both pass on healthy code; inject = killed / Proven / op `>` / `aria-pressed` / badge / readout names `shippingCents(5000) returned 299`; switch to Weak resets (op `>=`, test line changes); inject = survived / Needs-human / bounce+park copy; remove; Boundary inject → live status region; counters `3 injected \| 2 killed \| 1 survived`; Enter toggles | pass |
| Receipts | stat strip `367 284 3/3 109`; 6-stage comparison table; banner srcset + intrinsic width 1048 | pass |
| FAQ | Enter opens disclosure, answer visible, 6 items | pass |
| Docs | hub shows 10 cards; card → `/docs/readme/`; sidebar 10 links + current marked; prose headings render; no `.md`/`.html` internal links; 12 external citations all `rel=noopener` | pass |
| 404 | unknown URL returns HTTP 404; `/404.html` shows title "Page not found — Night Proof", visible `404` h1, message, `robots=noindex` | pass |
| Reduced motion | `.btn`, `.site-header`, `.faq summary` transition durations `0s,0s,0s` | pass |
| PPI — desktop DPR 2 | feature img selects the **664w** candidate for a 332 px slot (needed 664) | pass |
| PPI — mobile 390 @ DPR 3 | feature img selects the **996w** candidate; no horizontal overflow; all controls ≥ 24 px; table scrolls inside `.table-scroll` with page overflow 0; bench works on mobile | pass |

Screenshots: `evidence/e2e-home.png`, `e2e-home-full.png`, `e2e-bench.png`, `e2e-receipts.png`,
`e2e-faq.png`, `e2e-docs.png`, `e2e-doc-readme.png`, `e2e-doc-prd.png`, `e2e-404.png`,
`e2e-mobile-home.png`, `e2e-mobile-receipts.png`, `e2e-mobile-bench.png`.
Machine-readable: `e2e-report.json`.

## 3. Mosaic gates (served over HTTP — real bundled CSS/fonts)

Environment: `MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python`,
`PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright`.

| Gate | Scope | Result |
|---|---|---|
| Visual | **all 16 routes** (`/`, `/bench/`, `/receipts/`, `/faq/`, `/docs/`, 10 `/docs/<slug>/`, `/404.html`) | **16 / 16 gates, `visual_guarantee: true`, 0 blockers on every route**; soft warning only: 11–27 controls under 44 px per page |
| Audit | `dist/index.html`, `bench/`, `receipts/`, `faq/`, `docs/`, `docs/prd/` | **100**, 0 findings everywhere |
| Critique | same six pages | **100, pass**, 0 findings everywhere |
| Score | `dist/index.html`, `bench/`, `receipts/`, `docs/prd/` | **8.7, ship** — design 9 · usability 10 · creativity 7 · content 10 · originality 6, 0 blockers |
| Score | `faq/`, `docs/` hub | **7.8, revise** — 0 blockers; only missing `data-artifact` specimen on those two pages (design 8 / creativity 5 / originality 4) |

Mosaic tools used while building: `mosaic_cli.py score/critique/audit` before and after, `visual`
for rendered gates, `taste` (taste index 7.2 on v2), `recipe`/`forge`/`stacks` reviewed for Astro
routing and the type system, and the `mosaic-type` skill applied in full (variable fonts, only used
axes, display-face-only preload, swap, subsets, tabular numerals, measure 45–75 ch, line-height
< 1 for display, no fixed-height text containers).

### Gate failures found while rebuilding and how they were fixed

1. **Docs contrast 3.05** — Astro's default Shiki highlighting put light-theme inline colours on
   dark code blocks → `markdown.syntaxHighlight: false`, code uses the site palette (16.2 contrast).
2. **Docs overlap false-positives** (wrapped inline `code`, `a`, `strong`, `em` bounding boxes) →
   inline-blocks with `max-width:100%` and `overflow-wrap:anywhere` for prose tokens; links get
   vertical padding (≥ 24 px targets); `.docs-pager a` padded.
3. **Docs horizontal overflow 28 px** — long slash-separated token in prose → `.prose{overflow-wrap:break-word}`.
4. **404 gate "visible h1"** — the giant 404 was decorative; it is now the real visible `<h1>404</h1>`.
5. **Font-noise (5 declarations)** — already solved by tokens (3 role tokens + 2 `@font-face` in `fonts.css`).
6. **Missing focus-visible heuristic** in built HTML (CSS external) → real `:focus-visible` rules added
   to the inline critical block in `Base.astro` (visible ring before the bundle loads).
7. **Art payload 9.5 MB in AVIF/WebP** — halftone noise compresses badly; switched to 1-bit palette
   PNG variants → **349 KB for 31 files** and lossless crispness; dist 11 MB → **1.4 MB**.

## 4. Fleet checks re-run alongside

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -p tsconfig.json` | clean |
| Fleet tests | `npm test` | **109 passed / 10 files** |
| Crash rehearsal | `node scripts/crash-test.ts` | `CRASH-RESUME OK` |

## 5. Re-run everything

```bash
cd /opt/data/night-proof/fleet/site
npm run build && python3 validate.py
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright /opt/data/.venv/bin/python e2e_check.py
# serve dist for mosaic visual:
python3 -m http.server 4322 --directory dist &
cd /opt/data/plugins/mosaic
MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  python3 mosaic_cli.py visual --target http://127.0.0.1:4322/
python3 mosaic_cli.py score --path /opt/data/night-proof/fleet/site/dist/index.html --brief "Night Proof site"
python3 mosaic_cli.py critique --path /opt/data/night-proof/fleet/site/dist/index.html --brief "Night Proof site"
```
