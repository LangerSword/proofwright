# Site validation record (v2 — Hermes Agent visual language)

Run on 22 Dec 2026 against `site/index.html` + `fonts.css` + `img/`. Commands reproducible from
`fleet/`.

## 1. Static validator — `python3 site/validate.py` → **72 / 72 pass**

Covers: doctype/lang/charset/viewport/title/description; balanced tags; exactly one h1; ≥6 h2; ≥8 h3;
no skipped heading levels; unique ids; skip link is the first anchor; 5 anchored sections; every
hash link resolves; every local `docs/`, `img/` and `fonts.css` link exists; 8 local images declared;
zero external links/assets; CSS `url()` only data URIs; no inline handlers; no `javascript:`; script
makes no network calls and uses no eval; two embedded WOFF2 fonts in `fonts.css`; exactly three
`font-family` roles and three `border-radius` values in the page (no pill overload); 23 contrast
pairs meet AA/AAA (lowest 4.69); inline script parses under `node --check`; 7 `data-slot` markers +
`data-artifact`; 9 real claims (headline, 367, 284, 33.6 s, mutant ids, unit id, PR #101, 109 tests);
bench has healthy + mutated `shippingCents` and Proven/Needs-human/Idle verdicts; no Hermes brand
names in the copy; page weight **57 KB** markup (fonts in `fonts.css` 117 KB); illustration payload
1.25 MB; `LICENSES.md` present. Machine-readable: `validation-report.json`.

## 2. Browser E2E — `PLAYWRIGHT_BROWSERS_PATH=... /opt/data/.venv/bin/python site/e2e_check.py` → **47 / 47 pass**

Playwright + headless Chromium, page opened via `file://`:

| Area | Checks | Result |
|---|---|---|
| Load & fonts | title, h1 copy; both embedded fonts report loaded (`document.fonts.check`), exactly 2 faces; computed h1 = `Oswald` 120 px weight 200 | pass |
| Reference geometry | h1 inside the 900 px fold; hero app window starts above 900 and ends below it (peeks at the fold) | pass |
| Header | transparent + white text at top; after scroll: `.solid`, `rgb(242,242,242)` background, position sticky | pass |
| Keyboard | first Tab from fresh load reaches `.skip` (solid outline); Enter on inject toggles; Enter on FAQ summary opens it and the answer is visible | pass |
| Layout | no horizontal overflow at 1440 / 1024 / 390; 8 local images decode; feature image tops equal in row 1; feature H3 heights equal | pass |
| Bench, pointer | idle → inject = `killed` / Proven / op `>` / `aria-pressed=true` / badge shown / readout names "shippingCents(5000) returned 299" → switch to Weak resets to idle + `>=` → inject = `survived` / Needs-human / readout says bounce and park / tcode follows radio → remove → idle → Boundary + inject → live status region; counters `3 injected \| 2 killed \| 1 survived` | pass |
| Reduced motion | context `reduced_motion="reduce"`: computed `transitionDuration` `0s,0s,0s` for `.btn`, `.site-header`, `.faq summary` | pass |
| Mobile 390 | zero controls under 24 px; desktop nav hidden; hamburger visible; menu opens (`aria-expanded=true`), closes after choosing `#bench`; bench works (Proven) | pass |
| Errors | zero console/page errors at 1440 and 390 | pass |

Screenshots: `evidence/e2e-1440.png`, `evidence/e2e-1024.png`, `evidence/e2e-390.png`,
`evidence/e2e-390-bench.png`. Machine-readable: `e2e-report.json`.

## 3. Mosaic gates

Environment: `MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python`,
`PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright`.

| Gate | Command | Result |
|---|---|---|
| Visual (rendered) | `mosaic visual --target site/index.html` | **16 / 16 gates, `visual_guarantee: true`**, blockers `[]`. Desktop 1440×900: 22 controls, 0 small24, 0 overlaps, 0 contrast failures, focus-visible true, reduced-motion true. Mobile 390×844: 19 controls, 0 small24, 0 overlap, 0 contrast failures. Soft warning: 17–20 controls under 44 px. |
| Audit (text) | `mosaic audit --path site/index.html` | **100**, 0 findings (58,158 chars) |
| Critique | `mosaic critique --path site/index.html --brief "Night Proof landing page in the Hermes Agent visual language"` | **100, verdict pass**, 0 findings |
| Score | `mosaic score --path site/index.html --brief "..."` | **8.7, verdict ship** — design 9, usability 10, creativity 7, content 10, originality 6; evidence: tokens ✓, type roles ✓, artifact ✓, focus-visible ✓, reduced-motion ✓, content-slots ✓, proof/provenance ✓; `custom_element: false`, `reference_studies: 0` (CLI takes no references) |

Visual JSON kept at `../rea/visual-v2.json`; section screenshots at `../rea/v2shots/`.

### Visual-gate failures found and fixed in this pass

1. **Contrast (desktop + mobile):** announce button text ratio 1 (alpha background) → solid
   `#f2f2f2` background (blue on paper 8.22); six `.tag` spans in the app window at 4.34 → `#5c616d`
   (5.0+).
2. **Mobile overlaps (8):** the hero report window had a fixed 430 px height clipping cards 2–3, whose
   layout boxes overlapped the Features section below → on ≤640 px the window height is auto and
   cards 2–3 are hidden; desktop window (520 px) fits all three cards.
3. **Audit `pill-overload` + critique `radius-noise` (10 values):** all radii collapsed to 3 px,
   `8px 8px 0 0` (windows) and 50 % (dots/radios) — chips/tags/url pill became 3 px rectangles.
4. **Critique `font-noise` (5 declarations):** `@font-face` rules moved to `fonts.css`; the page now
   declares only the three role tokens (`--font-heading`, `--font-body`, `--font-mono`).
5. **Mobile horizontal overflow (91 px):** comparison table now scrolls inside
   `.table-scroll` (`role="region"`, `tabindex="0"`, min-width 640 px on mobile); run-block grid
   children get `min-width:0` and the code block scrolls internally.
6. **Feature alignment:** H3 min-height 2.2em + flex column with `margin-top:auto` images, so row 1
   images line up exactly (verified in E2E).

Earlier defects fixed before the gates: header invisible on blue (sheet background now blue);
fonts blocked over `file://` (CORS) → subset and embed as data URIs in `fonts.css`; mobile header
order now hamburger-left, wordmark-centre, CTA-right like the reference; code font size reduced so
line 5 fits the window.

## 4. Fleet-level checks re-run alongside

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -p tsconfig.json` | clean |
| Fleet tests | `npm test` | **109 passed / 10 files** |
| Crash rehearsal | `node scripts/crash-test.ts` | `CRASH-RESUME OK` |

## 5. Re-run everything

```bash
cd /opt/data/night-proof/fleet
python3 site/validate.py
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright /opt/data/.venv/bin/python site/e2e_check.py
cd /opt/data/plugins/mosaic
MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  python3 mosaic_cli.py visual --target /opt/data/night-proof/fleet/site/index.html
python3 mosaic_cli.py audit --path /opt/data/night-proof/fleet/site/index.html
python3 mosaic_cli.py critique --path /opt/data/night-proof/fleet/site/index.html --brief "Night Proof landing page in the Hermes Agent visual language"
python3 mosaic_cli.py score --path /opt/data/night-proof/fleet/site/index.html --brief "Night Proof: five-agent night-shift test-proof fleet landing page in the Hermes Agent visual language"
```

## 6. Known cosmetic notes

- 44 px tap-target preference not met on small inline links (soft gate; hard 24 px gate passes).
- Hero dial opacity 0.26 keeps the headline legible; on very narrow screens the dial is cropped by
  design (hero overflow hidden).
- The screenshot shown in the hero is a hand-built HTML/CSS app window with real run numbers, not a
  raster screenshot; the six feature illustrations and the receipts banner are generated halftone
  art (see `../rea/site_art.py`), not photographs.
- `mosaic score` reports `reference_studies: 0` because its CLI accepts no references; the reference
  study is in `README.md` and `../rea/ref/`.
