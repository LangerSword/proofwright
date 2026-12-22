# Proofwright — the site

A static, multi-page **Astro** site for Proofwright in the visual language of hermesagent.com:
electric-blue field alternating with paper bands, ultra-light condensed **Oswald Variable** display
type, **Mona Sans Variable** body, a centred two-line wordmark header, blue-duotone halftone
illustrations and an interactive "Adversary's bench". Built as a real site: clean URLs, no `.html`
or `#` in the address bar, PPI-aware responsive art, preloaded variable fonts, docs rendered from
the project's own markdown, OG image, favicons, web manifest, robots and a branded 404.

```
site/
  astro.config.mjs          site/base, trailingSlash: "always" (directory-format clean URLs)
  package.json              astro 7, sharp, @fontsource-variable/{oswald,mona-sans}
  scripts/
    sync-docs.mjs           copies ../../ docs → src/content/docs/*.md with frontmatter, rewrites links
    gen-art-variants.py     hi-res halftone art → 1-bit palette PNGs at 332–2096px (public/art)
    postbuild.mjs           rel=noopener on external links, optional sitemap, 404 + asset checks
  src/
    layouts/Base.astro      head/meta/OG/preload/inline critical tokens; header, footer, menu, skip
    components/             Announce, Header, Footer, AppWindow, Features, Stack, Bench, Faq, CtaBand
    pages/                  index, bench, receipts, faq, docs/index, docs/[slug], 404
    content/docs/           synced markdown (10 documents)
    styles/fonts.css        two @font-face rules (latin subsets, swap, variable axes)
    styles/global.css       tokens, components, docs prose, responsive, reduced motion, print
    assets/art/             hi-res source halftones (LA PNG, 1280px / 2192px / 1960px)
    lib/                    url() base-path helper, srcset() helper
  public/                   favicon.svg, favicon-32, apple-touch-icon, icon-192/512, og.png (1200×630),
                            manifest.webmanifest, robots.txt, art/*.png (31 1-bit variants)
  dist/                     built static site (16 pages, 59 files, ~1.2 MB) — committed for preview
  validate.py               77 static checks on dist/
  e2e_check.py              72 Playwright checks over a local HTTP server
  evidence/                 e2e screenshots at 1440 / DPR 2 / 390 @DPR 3
```

## Routes (clean URLs, trailing slash)

| URL | Page | Source |
|---|---|---|
| `/` | Hero + app window + 6-feature grid + **latest-redesign stack band** + CTA band | `src/pages/index.astro` + `Stack.astro` |
| `/bench/` | The interactive Adversary's bench | `src/pages/bench.astro` + `Bench.astro` |
| `/receipts/` | Stat strip, banner, local-vs-cloud table, run-it block | `src/pages/receipts.astro` |
| `/faq/` | Six-question native disclosure FAQ | `src/pages/faq.astro` + `Faq.astro` |
| `/docs/` | Documentation hub (10 documents) | `src/pages/docs/index.astro` |
| `/docs/<slug>/` | 10 docs rendered from markdown: `readme`, `prd`, `verification-report`, `morning-report-sample`, `security`, `audit-independent`, `rea-hermes-client`, `hermes-teardown`, `quality-checklist`, `env-example` | `src/pages/docs/[slug].astro` + content collection |
| `/404.html` | Branded 404 (noindex, visible 404 h1) — served by static hosts for unknown paths | `src/pages/404.astro` |

No link in the site's navigation, footer, docs or CTAs contains `.html` or a `#fragment`. The skip
link is the only `#` anchor and its click is intercepted so the address bar never shows `#main`.
Internal links resolve in `dist/`; the validator checks every one of them.

## Stack & build

```bash
cd site
npm install            # astro 7 + sharp + Fontsource variable fonts
npm run build          # sync-docs → astro build → postbuild checks   (~2 s)
python3 validate.py    # 77 static checks on dist/
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  /opt/data/.venv/bin/python e2e_check.py    # 72 browser checks over a local HTTP server
```

**Hosting.** `dist/` is fully static. `npm run build` defaults to `base: "/"`. For a sub-path
(GitHub Pages project site):

```bash
SITE_URL=https://user.github.io BASE_PATH=/proofwright npm run build
```

`SITE_URL` also turns on `dist/sitemap.xml` and appends the sitemap to `robots.txt`; without it no
fake domain is written. `base` is threaded through every href/srcset by `lib/url.ts`, so the same
build works at `/` or `/proofwright/`.

## Latest redesigns, taken into account (captured 22 Dec 2026)

Every site Proofwright sits between was re-measured live at 1440×900 with Playwright
(`../rea/ref2/observations.json`, `accents.json`, `*-hero.png`). The home page now carries a
**"Five tools. One night shift."** band that distils each current redesign into one tile, plus a
real **shift log** window; the receipts page adopts their stat-card and terminal patterns.

| Site | Measured latest redesign (22 Dec 2026) | Applied on our pages |
|---|---|---|
| **hermesagent.com** | unchanged: body `rgb(0,0,242)`, Oswald 200 120 px / 80 px, paper `rgb(242,242,242)`, rays + app window, header transparent → paper on scroll | the site's base language (kept) |
| **futureagi.com** | near-black body `rgb(5,6,10)`, ink `rgb(244,246,250)`, H1 Inter 300 93.6 px ls −2.34, thin announcement bar "New in Future AGI: Omega…", white pill `rgb(238,241,247)` + ghost pill (border white .24), blue radial glow, mono scroll caption | night band base `--night:#05060a`, blue radial glow, Omega tile with glow + outline chip (radius kept 3 px) |
| **tirioncode.com** | body `rgb(24,26,28)`, ink `rgb(233,235,240)`, H1 Outfit 300 67 px, accent **`rgb(18,110,211)`**, Space Mono buttons, radius 0, dashed frame with `|:` `:|` corners, install box with tabs + Copy, stat cards "32 PROVIDERS" (64 px blue numerals, mono labels) | `--stack-blue:#126ed3`; dashed frame + corner glyphs; Tirion tile with side rails and `33.6 s`; receipts stat strip → 4 hairline cards with 56 px numerals + mono labels; receipts run-it → terminal with **Fixture / Tirion live tabs + Copy** |
| **sonarsource.com** | body `rgb(244,246,248)`, ink `rgb(10,10,10)`, H1 **Sentient serif** 84 px two-tone (ink + `rgb(18,110,211)`), Space Mono uppercase eyebrow with a blue square, black square button + outlined button, dashed grid frame, diagonal **hatch band** | SonarQube tile on `#f4f6f8` with two-tone "Confidence, gated." + mono black `GATE · PASSED` chip; `.eyebrow-sq` square bullet on receipts; `.hatch` band + table eyebrow |
| **wemakedevs.org/hackathons/nightshift** | near-black `lab(2.06 …)`, Chakra Petch 700 144 px neon (magenta / cyan glow), `RUNS/NIGHT-SHIFT.LOG` terminal with coloured timestamps + green/amber statuses, yellow CTA `lab(92.7 −5.35 74.4)` ≈ `#ffd84d`, countdown chip | Night Shift tile with neon `NIGHT / SHIFT` + yellow `ENDS 23 DEC · 18:29 UTC` chip; the **shift log** window on home (`RUNS/SHIFT-VERIFY-3.LOG`, real lines from runs-verify-3, blue timestamps, green `3 / 3 killed`, amber `bounce 1 / 3`, `$ sleep 8h`) |

Deliberately not taken: logos, wordmarks, screenshots, copy or typefaces (we keep Oswald + Mona Sans
only), serif display, pill radii (radius system stays 3 px / `8px 8px 0 0` / 50 %), neon on the hero,
and external links to sponsor sites (marketing pages stay link-clean). Tiles use measured accents
and layout motifs, not brand assets.

## Typography (Mosaic `mosaic-type` applied in full)

- **Display / body / utility**: `Oswald Variable` (wght 200–700) for all headings and numerals,
  `Mona Sans Variable` (wght 200–900 × wdth 75–125%) for body, labels and nav (condensed at 80–85%
  width), `ui-monospace` for code. Three roles only; no fourth face.
- **Fonts via Fontsource** (`@fontsource-variable/oswald`, `@fontsource-variable/mona-sans`), self-
  hosted: **latin subset only** (28 KB Oswald + 98 KB Mona Sans, WOFF2 variable), declared in
  `src/styles/fonts.css` with `font-display: swap` and the full variable ranges. No Google Fonts
  request, no third-party CDN.
- **Preload only the display face** above the fold: every page has
  `<link rel="preload" as="font" type="font/woff2" crossorigin>` pointing at the hashed Oswald
  latin file; body text swaps in from `font-display: swap` and sits on a metric-friendly fallback
  stack (`"Arial Narrow"`, `"Helvetica Neue"`, Arial).
- **Scale & measure**: H1 `clamp(60px, 8.34vw, 120px)` / 0.98 line-height / −0.03em tracking
  (Mosaic: keep display line-height below 1); section H2 `clamp(48px, 5.6vw, 80px)`; feature H3
  `clamp(34px, 3.4vw, 48px)`; body 15.5–17 px at 1.5–1.62; prose measure capped at 74 ch.
- **Labels & data**: uppercase labels 11–12.5 px at 0.10–0.13em tracking; `font-variant-numeric:
  tabular-nums` on counters, stat strip, table, docs tables and code; numerals set in the display
  face; units and captions quieter than the numbers.
- **Fallback safety**: `-webkit-font-smoothing: antialiased`, `font-optical-sizing: auto`,
  `text-wrap: balance` on big headlines; no fixed-height text containers (mobile window height is
  `auto`), so 200% zoom / text scaling does not clip copy.

## PPI scaling & images

- All illustration is **two-colour halftone** (page blue `#0000f2` + paper `#f2f2f2`), so each
  variant is encoded as a **1-bit indexed PNG** — lossless, 10–20× smaller than WebP/AVIF for this
  dot pattern, and crisp at any density. Every file carries real `width`/`height`.
- **Responsive width descriptors** (`srcset` + `sizes`, generated by `lib/art.ts`):
  - feature art: `332 / 498 / 664 / 996` w, `sizes="(max-width:640px) 92vw, (max-width:960px) 44vw, 332px"`
    → DPR 1 picks 332, DPR 2 picks 664, DPR 3 picks 996 (verified in E2E).
  - receipts banner: `524 / 786 / 1048 / 1572 / 2096` w.
  - hero dial (decorative): `450 / 900` w at `opacity .26`.
- The product "screenshot" in the hero and the bench is **HTML/CSS**, not a raster image, so it is
  pixel-crisp at every DPR and on zoom.
- Viewport: `width=device-width, initial-scale=1, viewport-fit=cover`; `theme-color`, `color-scheme`.
- Brand assets: SVG favicon + 32 px PNG, 180 px apple-touch-icon, 192/512 PWA icons (maskable),
  1200×630 `og.png`, web manifest (standalone, `#0000f2` theme), `robots.txt`.

## Design system & tokens

| Token | Value | Notes |
|---|---|---|
| `--blue` / `--blue-deep` | `#0000f2` / `#000092` | field & buttons / headings & links on paper; 8.2 on paper, 13.3 |
| `--paper` / `--paper-2` | `#f2f2f2` / `#fdfdfd` | paper bands, cards; ink 15.6, muted 6.5 |
| `--ink` / `--muted` | `#1a1a1a` / `#56565f` | body / secondary |
| `--on-blue` / `--on-blue-dim` | `#f2f2f2` / `#d5dbff` | 8.2 / 6.75 on blue |
| `--line` / `--line-blue` / `--fail` | hairlines / `#b3261e` | 6.5 with white |
| radius | 3 px, `8px 8px 0 0`, 50 % | three values only |
| motion | `.16–.25s cubic-bezier(.22,.61,.36,1)` | zeroed under `prefers-reduced-motion` |
| `--night` / `--night-2` | `#05060a` / `#0a0c12` | stack band + shift log ground |
| `--night-ink` / `--night-muted` | `#eef0f6` / `#a3a8b8` | 17.8 / 8.5 on night |
| `--night-line` | `rgba(238,240,246,.16)` | dashed frame + night hairlines |
| `--stack-blue` | `#126ed3` | Sonar + Tirion accent; large text on night 4.05, on `#f4f6f8` 4.62 |
| `--neon-pink` / `--neon-cyan` / `--yellow` | `#ff4fd8` / `#57e6ff` / `#ffd84d` | Night Shift tile only; `#05060a` on yellow 14.6 |

The inline critical block in `Base.astro` carries the tokens and the `:focus-visible` rule so first
paint has colour and a visible focus ring before the bundled CSS arrives (also what the Mosaic text
gates read). Contrast pairs are asserted in `validate.py` (23 pairs, lowest 4.69).

## The Adversary's bench (`/bench/`)

Real `shippingCents` from `target-testbed/src/pricing/shipping.ts` and mutant `mut-1de4b449c6`
(line 8, `>=` → `>`) run in the page. Pick Boundary or Weak, inject: both pass on healthy code (the
trap); with the mutant, Boundary returns `shippingCents(5000) = 299` → **KILLED / Proven**; Weak
still passes → **SURVIVED / Needs-human** (bounce ×3, then park). Changing the test removes the
mutant so the verdict always belongs to the current test. Live region `role=status aria-live=polite`,
`aria-pressed` on the button, 24 px custom radios in a fieldset, tabular counters.

## Docs pipeline

`npm run sync-docs` reads `fleet/README.md`, `../PRD.md`, `../VERIFICATION.md`, `fleet/docs/*`,
`fleet/evidence/morning-report-sample.md` and `fleet/.env.example`, adds frontmatter (title, kicker,
description, order), demotes the leading H1 to H2, escapes stray angle-bracket placeholders, and
rewrites relative links to `/docs/<slug>/`. Astro renders them as prose inside a sticky-sidebar
docs layout with prev/next pager; external citations get `rel="noopener noreferrer"` in
`postbuild.mjs`. Markdown syntax highlighting is disabled so code blocks use the site's own
palette (dark well, 16.2 contrast).

## Art pipeline

`../rea/site_art.py` (via `../rea/site_art_hires.py`) computes luminance fields (target, moon +
parked satellite, sunrise report sheet, five-node constellation, shield, interrupted pulse, night→
morning horizon, hero dial) and renders halftone dots into `src/assets/art/*.png`. Then
`scripts/gen-art-variants.py` thresholds each into 1-bit palette PNGs at the widths above (31 files,
349 KB total). No third-party images; fonts under OFL (see `LICENSES.md`).

## What comes from hermesagent.com (reference study)

Measured live at 1440×900 with Playwright on 22 Dec 2026: body `rgb(0,0,242)`; paper `rgb(242,242,242)`;
H1 Oswald 200 120 px, −3.6 px tracking; H2 80 px; H3 48 px; nav 14 px condensed, 1.4 px tracking;
header transparent over blue → paper on scroll; 46 px announce strip; app window peeking at the fold.
This site keeps that rhythm and type scale with its own copy, layout, art, app window, bench and
docs. No Hermes copy, wordmark, logo, screenshot, feature art or starburst is used; marketing copy
never names Hermes (documentation pages cite their sources honestly).

## Honest limits

- Fontsource latin subset covers the page's English glyphs and punctuation; a few decorative UI
  arrows (`↻ ⋯ ⌕`) fall back to the system font — intentional, they are not brand glyphs.
- `og:image` / canonical use relative paths unless `SITE_URL` is set at build time (no fabricated
  domain); set `SITE_URL` before deploying so social cards resolve absolutely.
- Hero-dial art tops out at 900 px (900 w descriptor): at DPR 3 on a 390 px phone the browser takes
  the 900 px file for a ~468 CSS px slot (≈1.9×), slightly under 3×, acceptable for a 26 %-opacity
  decorative layer. Feature art and the banner do reach 3×.
- Mosaic text-score heuristic gives FAQ and the docs hub 7.8 (no `data-artifact` specimen on those
  pages) while the rendered visual gate passes 16/16 on every page; the home, bench, receipts and
  docs-article pages score 8.7 "ship".
- 44 px tap-target preference is not met on small inline links (soft gate); the hard 24 px gate
  passes on every page, and the docs layout wraps link targets as inline-blocks with padding ≥ 24 px.

## Validation snapshot (22 Dec 2026, after the latest-redesign pass)

- `npm run build`: 16 pages, 59 files, dist **1.2 MB** (CSS 36.5 KB, home HTML 22.8 KB, two woff2 126 KB, 31 art PNGs 349 KB)
- `python3 validate.py`: **77 / 77** static checks
- `e2e_check.py`: **72 / 72** browser checks (10 routes, clean URLs, skip link, bench flow, tabs/copy, docs, 404, DPR 2/3 srcset, mobile, reduced motion, 0 console errors)
- Mosaic: visual **16 / 16 gates, `visual_guarantee: true`, 0 blockers on all 16 routes**; audit 100; critique 100 pass; score **8.7 ship** on home / bench / receipts / docs article, 7.8 (0 blockers) on FAQ and the docs hub
- Full record: `VALIDATION.md`
