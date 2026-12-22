# Night Proof — product site

A landing page built in the **visual language of hermesagent.com** (the Hermes Agent page): full-bleed
electric blue, paper bands, ultra-light condensed display type, a centred wordmark header, a product
window peeking at the fold, numbered feature grid with blue duotone halftone art, a comparison table
in place of pricing, and a huge-wordmark footer. All content, copy, illustrations and the interactive
bench are original to Night Proof.

```
site/
  index.html            58 KB page: markup, inline CSS, one inline script
  fonts.css             117 KB: embedded WOFF2 subsets of Oswald + Mona Sans (base64 data URIs)
  img/                  8 original halftone PNGs (~1.3 MB): hero dial, 6 feature arts, receipt banner
  LICENSES.md           SIL OFL 1.1 notices for the two embedded fonts
  validate.py           72 static checks (structure, a11y, contrast, links, fonts, script, content)
  e2e_check.py          47 browser checks with Playwright (fonts, layout, bench, header, menu, motion)
  evidence/             e2e screenshots at 1440 / 1024 / 390 (+ mobile bench)
  docs/                 copies of the paper trail served beside the page
```

## View it

```bash
cd fleet
python3 -m http.server 4322 --directory site     # open http://127.0.0.1:4322/
```

Works from `file://` too (fonts are embedded, all paths local, no network calls). Any static host
works — publish `site/` as-is; `docs/` sits beside the page so the paper-trail links resolve.

## What was taken from the Hermes Agent page (reference study)

Measured live at 1440×900 on 22 Dec 2026 with Playwright (`getComputedStyle` + bounding boxes):

| Element | hermesagent.com (measured) | Night Proof (this page) |
|---|---|---|
| Body / field | `rgb(0,0,242)` full-bleed | `--blue: #0000f2`, body + `.sheet` blue, paper bands on top |
| Paper band | `rgb(242,242,242)` | `--paper: #f2f2f2` |
| Announce strip | 46 px blue bar, 13 px uppercase white text + white 3 px-radius button | same geometry: "Night Shift 2026 · Live unit proven: 3/3 mutants killed" + "Read the morning report" |
| Header | transparent over the hero; on scroll becomes paper with blue text/CTA; left links at x≈162/414, centred 2-line wordmark (Oswald 300, 30 px, −2.4 px), right links + CTA | sticky header, same behaviour (`html.js .site-header:not(.solid)` → transparent; `.solid` on scroll), 96 px tall, max-width 1144 px, same layout order |
| Nav type | Mona Sans condensed 14 px, weight 500, tracking 1.4 px, uppercase, padding 10/12 | identical (font-stretch 80 %, 14 px, ls 1.4 px) |
| Hero H1 | Oswald 200, 120 px, ls −3.6 px, lh ~1.08, `#f2f2f2`, 2 lines centred | Oswald 200, clamp → 120 px at 1440, ls −0.03 em, lh 0.98, 2 lines: "Tests That Earn / Their Merge." |
| Hero sub | 16 px/24, weight 500, 2 lines, max 450 px | same (16 px, 500, max 470 px) |
| Hero actions | white rect button (3 px radius, blue text) + underlined white text link | `.btn-white` "Put a mutant on trial" + underlined "Read the morning report ↓" |
| Hero art | radial line-art burst + blue duotone halftone illustration behind the headline | 100-ray inline SVG fan (centre 58 % down) + generated halftone dial (`img/hero-dial.png`, opacity .26) |
| App window | macOS-style browser chrome, pill URL bar, light app UI peeking at the fold (top ≈ 750 px) | `.hero-window` (1060 px wide, top ≈ 731 px): chrome, URL `nightproof.local/runs-verify-3`, sidebar + morning-report cards from the real run |
| Features | paper band, H2 Oswald 200 80 px (dark blue `rgb(0,0,145)`), 3-col grid, micro label `01 CONNECT`, H3 Oswald 300 48 px, ~15.6 px body, square blue duotone image | identical grid & type scale with 01–06 Prove/Park/Report/Fleet/Gates/Resume and six generated halftone images (640×520) |
| Table band | paper, H2 80 px, wide duotone banner, comparison table with a highlighted column and check marks | "The Receipts": H2, `img/banner.png` (1096×320), 4-column local/cloud table, highlighted "Local · Tirion live" column, ✓ marks |
| Blue second half | "Hermes Agent In Any Surface": centred white H2 80 px, 2-col copy + app window | "Put A Mutant On Trial": centred white H2, 2-col bench copy + live code window (the interactive take on that section) |
| FAQ | paper, 80 px heading, thin blue rules, condensed blue questions, `+`/`−` toggle, small answers | 6 native `<details>` with `+`/`−` rotation, same rule/type system |
| Footer | giant wordmark + columns + legal line | giant "NIGHT PROOF" (Oswald 200, 150 px), 4 columns, status line |
| Typefaces | Oswald (headings) + Mona Sans (body), OFL | the same two families, subset and embedded from the public web-assets bundle; no external requests |

**Not copied:** no Hermes copy, wordmark, logo, layout screenshot, feature art, or the starburst
illustration. The sidebar/morning-report UI, the bench code window, the comparison content, the
six feature halftones, the hero dial and every sentence are Night Proof's own. The page copy never
names Hermes; `docs/rea-hermes-client.md` is linked only as a project artifact name.

## Design system

**Concept:** "a night-shift instrument rendered in Hermes' editorial language" — the blue field is
the night, the paper bands are the morning report, halftone dot-matrix art is the proof print-out.

Tokens (`:root`):

| Token | Value | Use / contrast |
|---|---|---|
| `--blue` | `#0000f2` | field, buttons, chips · white on blue 8.22 |
| `--blue-deep` | `#000092` | headings on paper 13.26, links on paper 13.26 |
| `--paper` / `--paper-2` | `#f2f2f2` / `#fdfdfd` | paper bands, cards · ink 15.55, muted 6.49 |
| `--ink` / `--muted` | `#1a1a1a` / `#56565f` | body copy / secondary |
| `--on-blue` / `--on-blue-dim` | `#f2f2f2` / `#d5dbff` | on blue 8.22 / 6.75 |
| `--line` / `--line-blue` | `rgba(0,0,146,.30)` / `rgba(242,242,242,.34)` | hairlines on paper / on blue |
| `--fail` | `#b3261e` | Needs-human chip, 6.54 with white |
| type | `--font-heading: Oswald` (200/300/400), `--font-body: "Mona Sans"` (420/500/600, stretch 80–85 %), `--font-mono: ui-monospace…` | 3 families, subset + embedded (25 KB + 94 KB base64) |
| radius | 3 px (buttons, chips, tags, rows, code), `8px 8px 0 0` (windows), 50 % (dots, radios) | 3 values only |

Sizes: display clamp(60, 8.34vw, 120) px; section H2 clamp(48, 5.6vw, 80) px; feature H3
clamp(34, 3.4vw, 48) px; body 15.5–16 px / 1.5; micro labels 12.5 px uppercase tracking .115 em.
Layout: sheet max 1568 px on a blue body (blue gutters on wide screens); content 1096 px; header
max 1144 px; features grid 3 cols / gap 26 px; breakpoints 960 px and 640 px.

**Signature moves:** (1) the page alternates electric blue and paper exactly like the reference, with
a halftone "proof dial" of ticks and stars behind the hero and six generated halftone prints that
each encode a feature (target, orbit + parked satellite, sunrise sheet, five-node constellation,
shield, interrupted pulse); (2) the second blue band is a working **Adversary's bench**: the real
`shippingCents` from `target-testbed/src/pricing/shipping.ts` and its mutant `mut-1de4b449c6`
(line 8, `>=` → `>`) run in the page — pick Boundary or Weak, inject, and the window shows the
operator flip, the highlighted line, a Proven / Needs-human verdict, the concrete values and
cumulative counters. Both tests pass on the healthy code (the trap); changing the test removes
the mutant so the verdict always belongs to the current test. The verdict lives in a
`role="status" aria-live="polite"` region and the button exposes `aria-pressed`.

**Accessibility & motion:** skip link first, one h1, labelled sections and navs, radio group in
fieldset/legend with 24 px custom radios, native `<details>` FAQ, visible focus ring (`:focus-visible`
blue on paper / white on blue), reduced-motion media query zeroes transitions and smooth scroll,
mobile menu with `aria-expanded`/`aria-controls` and Escape close, 390 px layout has no horizontal
overflow (the comparison table scrolls inside its own region), all controls ≥ 24 px.

**Honest limits:** the 44 px tap-target preference is met by primary controls but not by small
inline links (17 controls, soft gate); the artwork is abstract halftone illustration, not a
literal screenshot library; the score gate's `reference_studies` stays 0 because its CLI takes no
references (the study is above).

## Regenerate the art and fonts

- Art: `python3 ../rea/site_art.py` (see `night-proof/rea/site_art.py`) — pure luminance fields
  converted to halftone dots with PIL; outputs `img/*.png` in LA mode over transparent background.
- Fonts: `fonts.css` holds the two base64 WOFF2 subsets (Oswald-latin, MonaSans-latin from the
  public hermesagent.com asset bundle, subset to the page's characters with fontTools). Licenses
  in `LICENSES.md`.

## Validation

See `VALIDATION.md`. Current: **72/72** static checks · **47/47** browser checks · Mosaic visual
**16/16 gates (visual_guarantee true)**, audit **100**, critique **100 pass**, score **8.7 ship**.

## Refresh the docs copies

```bash
cp ../README.md docs/readme.md
cp ../../PRD.md docs/prd.md
cp ../docs/SECURITY.md docs/security.md
cp ../../VERIFICATION.md docs/verification-report.md
cp ../evidence/morning-report-sample.md docs/morning-report-sample.md
cp ../.env.example docs/env.example
cp ../docs/audit-independent.md docs/audit-independent.md
cp ../docs/rea-hermes-client.md docs/rea-hermes-client.md
```
