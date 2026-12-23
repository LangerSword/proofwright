# Site validation record (v4 — Astro site + latest-redesign stack band)

Run on 22 Dec 2026 against `fleet/site` (built into `dist/`). Reproducible from `site/`.

## Build

```
npm run build
→ sync-docs: 10 docs → src/content/docs
→ astro build: 16 pages, 59 files, dist = 1.2 MB
  (CSS 36.5 KB, home HTML 22.8 KB, JS 2.4 KB, 2 woff2 126 KB, 31 1-bit art PNGs 349 KB, og.png 292 KB)
→ postbuild: 16 pages, sitemap skipped (SITE_URL unset), expected files present
```

## 1. Static validator — `python3 validate.py` → **77 / 77 pass**

All v3 checks (16 pages, clean URLs with no `.html` / internal `.md` / `#` except the skip link, meta +
canonical + OG/Twitter + manifest on every page, 1 h1 per page, heading order, skip link, every internal
link + srcset candidate resolves, img width/height/alt, 23 → now **43 contrast pairs** ≥ AA/AAA, 3 radius
values, 3 font roles + 2 `@font-face`, display-face preload with crossorigin on every page, tabular
numerals, 1-bit palette PNG art (IHDR bit depth 1), docs pages with sidebar + prose + rel=noopener,
404 noindex, real claims, budgets) **plus the latest-redesign additions**:

- `id="stack"` + "Five tools." band on home; exactly five tiles in order `hermes, fagi, tirion, sonar, nights`
- `data-artifact="shift-log"`, `RUNS/SHIFT-VERIFY-3.LOG`, `06:30`, `3 / 3 killed` in the log
- night + stack tokens inlined (`--night:#05060a`, `--stack-blue:#126ed3`, `--neon-pink:#ff4fd8`, `--yellow:#ffd84d`)
- receipts: 2 `role="tab"` + 2 `role="tabpanel"`, tablist + `aria-controls` ↔ panel ids, `#copyCmd` with accessible name, 4 `.stat` cards each with `.stat-top`, `.hatch` rule + square-bullet eyebrow
- new contrast pairs for the night band: night ink 17.77, night muted 8.54 (7.35 on the Tirion tile), stack blue on night 4.05 (large text ≥ 3), stack blue on Sonar tile 4.62, Sonar copy 9.57, neon white 18.92, yellow chip text 14.64, shift-log timestamp 7.74, ok 11.33, warn 11.09, dim 5.2, log text 14.09, tab 8.58 — lowest pair overall 4.05 (large), lowest normal-text pair 4.62

Machine-readable: `validation-report.json`.

## 2. Browser E2E — `e2e_check.py` → **72 / 72 pass**

Serves `dist/` over a local `http.server` and drives headless Chromium; clipboard permissions granted
for the copy test.

| Area | Checks | Result |
|---|---|---|
| Routes (10) | `/`, `/bench/`, `/receipts/`, `/faq/`, `/docs/`, 5 docs pages: 200, single h1, clean URL, fonts loaded, no overflow | pass |
| Errors | zero console/page errors across routes | pass |
| Home | Oswald Variable 120 px 200 h1, Oswald preloaded, hero window peeks at fold, header transparent → solid, skip link focus without `#` in URL, nav → `/bench/` & `/docs/` clean, feature alignment, 6 srcset images + dial | pass |
| **Stack band** | 5 `.tool` tiles render with headings; `.shiftlog` shows `00:30`, `06:30` and `3 / 3 killed`; headline "Five tools / One night shift"; stack grid → 1 column at 390 | pass |
| Bench | baseline, inject → killed/Proven, op `>`, readout values, Weak reset, survive/Needs-human, counters `3 injected \| 2 killed \| 1 survived`, Enter toggle | pass |
| Receipts | stat strip text `367 284 3/3 109`; 4 `.stat-top` cards; banner srcset; **tabs**: click Tirion live → live panel visible with `node src/cli.ts run … --mode live`, ArrowLeft back to Fixture; **Copy** → button reads "Copied" and clipboard contains `node src/cli.ts shift --root runs-verify-1` | pass |
| FAQ | Enter opens, answer visible, 6 items | pass |
| Docs | 10 cards, card → `/docs/readme/`, sidebar current, prose, no `.md`/`.html` links, 12 external citations `rel=noopener` | pass |
| 404 | unknown URL 404; `/404.html` branded, visible `404` h1, noindex | pass |
| Reduced motion | transitions `0s,0s,0s` | pass |
| PPI | DPR 2 → 664 w candidate for 332 px slot; DPR 3 (390) → 996 w; all mobile controls ≥ 24 px; table scrolls in `.table-scroll`; bench works on mobile | pass |

Screenshots: `evidence/e2e-home.png`, `e2e-home-full.png`, `e2e-stack.png`, `e2e-bench.png`,
`e2e-receipts.png`, `e2e-faq.png`, `e2e-docs.png`, `e2e-doc-readme.png`, `e2e-doc-prd.png`,
`e2e-404.png`, `e2e-mobile-home.png`, `e2e-mobile-receipts.png`, `e2e-mobile-bench.png`.

## 3. Mosaic gates (served over HTTP)

- **Visual: 16 / 16 gates, `visual_guarantee: true`, 0 blockers on all 16 routes** —
  `/`, `/bench/`, `/receipts/`, `/faq/`, `/docs/`, `/404.html` and all 10 `/docs/<slug>/` pages
  (`../rea/visual-all-final.txt`). Soft warning only: controls under 44 px (small inline links).
- **Audit 100** and **Critique 100 pass** on `dist/index.html`, `bench/`, `receipts/`, `faq/`, `docs/`, `docs/prd/`.
- **Score 8.7 ship** on `dist/index.html`, `bench/`, `receipts/`, `docs/prd/` (design 9 · usability 10 · creativity 7 · content 10 · originality 6, 0 blockers); **7.8** (0 blockers) on `faq/` and `docs/` hub (no `data-artifact` specimen).

### Failures found in the latest-redesign pass and fixed

1. **Home contrast** — the Hermes tile numeral rendered `#0000f2` on the `#0000f2` tile (1.84) →
   `.tool-hermes .big{color:var(--on-blue)}` (8.22).
2. **Receipts overlaps (4)** — inline numeral + mono label boxes flagged as overlapping → wrapped in a
   `.stat-top` flex row with baseline alignment; 0 overlaps after.
3. **Radius count 5** — new pill chip and a `border-radius:0` pushed the radius set over 3 → rounded both
   to the 3 px system token; back to exactly 3 values (3 px, `8px 8px 0 0`, 50 %).
4. **Stack log line clipped** — the mutants line was shortened to fit the 470 px window (two mutant ids;
   the third stays in the hero window).
5. **Corner glyphs** `|:` / `:|` drew dark masks over the glow → glyphs moved above the frame line with no background.
6. Older fixes kept: Shiki off, prose inline-blocks (no overlap false positives), `overflow-wrap` for long
   tokens, visible 404 h1, inline `:focus-visible`, 1-bit art, Fontsource subsets.

## 4. Fleet checks re-run alongside

| Check | Result |
|---|---|
| `npx tsc -p tsconfig.json` | clean |
| `npm test` | 116 passed / 11 files |
| `node scripts/crash-test.ts` | CRASH-RESUME OK |

## 5. Reality pass (23 Dec 2026, after the two shift epochs)

Every local-mode/fixture claim on the site was replaced with values read from
`fleet/docs/real-data.json` (extracted from `runs-shift-1/`, `runs-shift-2/`, the GitHub API and the
SonarQube API):

- **Home hero window** now shows the real cloud result: 264 merged · 103 needs-human · 367 queued;
  proven card `np-src-pricing-shipping-L6-L11` (PR #1, mutants `mut-5e82265397`,
  `mut-1de4b449c6`, `mut-94031a7ed1`, 3/3 killed, 27.5 s author pass); parked card
  `np-src-strings-words-L8-L15` (0/1 killed, `mut-c27e842c48` line 12 `<=` → `<`, 3 passes);
  skipped card `np-src-collections-uniqueby-L15-L22` (no mutable site).
- **Stack band shift log** now quotes real `night-shift-2` lines (05:31 IST start at `--parallel 4`,
  09:25 scout, 09:27 Tirion 80.7 s, baseline green, 3/3 killed, 09:28 SonarQube cloud gate OK on PR
  #283, merge, 09:31 report 161 merged / 20 needs-human). Tirion tile: median author pass 44.3 s.
- **Receipts**: 367 / 264 / 3/3 / 116 stat cards; comparison table shows the cloud column as
  verified (264 PRs merged, gate OK on every merge, 6 h 40 m + 4 h unattended, resume at superstep
  4); local artifact PR #101 kept only in the local-mode columns; queue caption updated with the
  103-park breakdown; command + "What you get" panel updated.
- **FAQ** gained "What happened to the other 103 units?" and "Did the shift really run for six hours
  unattended?" → 8 disclosures (validate + e2e updated).
- **Bench** stays on the real PR #1 mutant `mut-1de4b449c6` (confirmed in `runs-shift-1` events).
- Docs synced from source: README (real numbers + adopt-on-repo guide + templates), VERIFICATION.md,
  morning report sample (verbatim excerpt of `runs-shift-1/reports/night-shift-1.md`), PRD status
  row, audit carries a historical-snapshot note.
- Re-ran: `npm run build` (16 pages, 59 files, 1203 KB), `validate.py` **77/77**,
  `e2e_check.py` **72/72**, `mosaic visual` on the changed routes.

## 6. Re-run everything

```bash
cd /opt/data/night-proof/fleet/site
npm run build && python3 validate.py
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright /opt/data/.venv/bin/python e2e_check.py
python3 -m http.server 4322 --directory dist &
cd /opt/data/plugins/mosaic
MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  python3 mosaic_cli.py visual --target http://127.0.0.1:4322/
python3 mosaic_cli.py score --path /opt/data/night-proof/fleet/site/dist/index.html --brief "Proofwright site"
python3 mosaic_cli.py critique --path /opt/data/night-proof/fleet/site/dist/receipts/index.html --brief "Proofwright site"
```
