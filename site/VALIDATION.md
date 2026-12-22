# Site validation record

Run on 21–22 Dec 2026 against `site/index.html` (final hash in `git log`). Commands are reproducible
from `fleet/` unless noted.

## 1. Static validator — `python3 site/validate.py` → **48 / 48 pass**

Covers: doctype/lang/charset/viewport/title/description; balanced tags; exactly one h1; ≥5 h2 with
no skipped heading levels; unique ids; skip link is the first anchor; every `#hash` link resolves;
every local `docs/` link exists (6); zero external resources or links; no CSS `url()`; no inline
`on*` handlers; no `javascript:`; no `eval`/`new Function`; radio inputs labelled + fieldset/legend;
`role=status` + `aria-live`; 6 `details`/`summary` pairs; `type=button`; decorative SVGs hidden;
named tokens; `:focus-visible`; `prefers-reduced-motion`; 14 token contrast pairs meet AA (lowest:
paper accent 5.8, line numbers 6.2); inline script parses under `node --check`; 7 `data-slot`
markers; real claims present (367, 284, 33.6, mutant ids, unit id); no raster images; page weight
57.2 KB; bench contains healthy + mutated implementations and all three verdict strings.
Machine-readable: `validation-report.json`.

## 2. Browser E2E — `PLAYWRIGHT_BROWSERS_PATH=... /opt/data/.venv/bin/python site/e2e_check.py` → **26 / 26 pass**

Playwright + headless Chromium, page opened via `file://`:

| Area | Checks | Result |
|---|---|---|
| Load & first screen | title, h1 copy, h1 box inside 900 px fold | pass |
| Layout | no horizontal overflow at 1440 / 1024 / 390 | delta 0 at all three |
| Bench, pointer | starts idle → boundary+inject = `killed` / PROVEN / op shows `>` / `aria-pressed=true` → switch to weak = `survived` / NEEDS-HUMAN / copy says bounce+park → reset = idle + `>=` | all pass |
| Bench, keyboard | first Tab from fresh load reaches `.skip` (outline solid 2px); Enter on inject toggles; Enter on FAQ summary toggles | pass |
| Reduced motion | context `reduced_motion="reduce"`: computed `transitionDuration` = `0s,0s,0s` for `.btn`, nav link, summary | pass |
| Mobile 390 | zero controls under 24 px; bench works (PROVEN); no page errors | pass |
| Errors | zero console/page errors at 1440 and 390 | pass |

Screenshots: `evidence/e2e-1440.png`, `evidence/e2e-1024.png`, `evidence/e2e-390.png`,
`evidence/e2e-390-bench.png`. Machine-readable: `e2e-report.json`.

## 3. Mosaic gates

Environment: Playwright Python venv `/opt/data/.venv`, Chromium at
`/opt/data/.cache/ms-playwright`, `MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python`.

| Gate | Command | Result |
|---|---|---|
| Visual (rendered) | `mosaic visual --target site/index.html` | **16 / 16 gates, `visual_guarantee: true`**, blockers `[]`. Desktop 1440×900: 28 controls, 0 small24, 0 overlaps, 0 contrast failures, focus-visible true, reduced-motion true, h1 in first screen, 1535 colours / 26.4 spread. Mobile 390×844: 0 small24, same passes. Soft warning: 26 / 28 controls under 44 px (44 px is a soft preference; the hard 24 px gate passes). |
| Audit (text) | `mosaic audit --path site/index.html` | **100**, 0 findings |
| Critique | `mosaic critique --path site/index.html --brief "Night Proof landing page"` | **100, verdict pass**, 0 findings; strengths listed include non-generic copy, one primary heading, focus-visible, visible content contract, reduced-motion, named tokens |
| Score | `mosaic score --path site/index.html --brief "..."` | **8.7, verdict ship** — design 9, usability 10, creativity 7, content 10, originality 6; evidence: tokens ✓, type roles ✓, artifact ✓, focus-visible ✓, reduced-motion ✓, content-slots ✓, proof/provenance ✓; `custom_element: false` (no custom element used) and `reference_studies: 0` (CLI takes no references — the study lives in `README.md` and `../rea/ref/`) |

Visual run JSON kept at `../rea/visual-final2.json`; screenshots are written by the Mosaic tool to
`/opt/data/plugin-data/mosaic/visual/<id>/desktop-1440.png` and `mobile-390.png`.

## 4. Fleet-level checks re-run alongside

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -p tsconfig.json` | clean |
| Fleet tests | `npm test` | **109 passed / 10 files** |
| Crash rehearsal | `node scripts/crash-test.ts` | `CRASH-RESUME OK` |
| Queue | `node scripts/probe-queue.ts` | 367 units |

## 5. Reviewed by eye (1440 and 390)

Reviewed screenshots for hero, proof rule, bench (both states), crew ledger, morning paper, evidence
table, run-it, FAQ, mobile hero and mobile bench. Fixed after review: line-number contrast (2.54 →
6.2), FAQ closed-state overlap (explicit `details:not([open]) > .answer{display:none}`), mobile tap
targets (controls 24 px), inline-code readability on dark/paper, `<pre>` markup validity (line rows
as spans), mobile eyebrow one-line fit. Known cosmetic notes: 44 px preference not met on nav labels
and small links; DejaVu is the container's rendering font for the serif/sans stacks (design stacks
prefer Iowan/Georgia and Helvetica where present — no webfonts by design).

## 6. Re-run everything

```bash
cd /opt/data/night-proof/fleet
python3 site/validate.py
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright /opt/data/.venv/bin/python site/e2e_check.py
cd /opt/data/plugins/mosaic
MOSAIC_BROWSER_PYTHON=/opt/data/.venv/bin/python PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  python3 mosaic_cli.py visual --target /opt/data/night-proof/fleet/site/index.html
python3 mosaic_cli.py audit --path /opt/data/night-proof/fleet/site/index.html
python3 mosaic_cli.py critique --path /opt/data/night-proof/fleet/site/index.html --brief "Night Proof landing page"
cd /opt/data/night-proof/fleet && npm test
```
