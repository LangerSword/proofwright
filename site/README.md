# Night Proof — product site

A single-file, dependency-free landing page for Night Proof: `index.html` (inline CSS + one inline
script, no fonts, images, analytics or network calls). Everything it claims is measured in this
repo; the numbers, the report and the code sample all come from real runs.

```
site/
  index.html            the page (≈57 KB, self-contained)
  validate.py           48 static checks: structure, a11y, contrast, links, script, content
  e2e_check.py          26 browser checks with Playwright (layout, bench, keyboard, motion, mobile)
  evidence/             e2e screenshots (1440 / 1024 / 390 + mobile bench)
  docs/                 copies of the paper trail served beside the page
  validation-report.json, e2e-report.json   machine-readable results
```

## View it

```bash
cd fleet
python3 -m http.server 4322 --directory site     # then open http://127.0.0.1:4322/
```

Any static host works (GitHub Pages from `site/`, Cloudflare Pages, S3). `docs/` sits beside the page
so the paper-trail links resolve. Everything works from `file://` too.

## The idea

**The page travels from night to morning.** Night Proof is a night-shift crew, so the page opens on
an ink-dark console — a quiet hatch grid, a dial of ticks, one oversized serif headline and a live
proof instrument — and then, at the morning report, the ground turns to ruled paper. The claim and
the artifact are the same journey: ink → paper, console → report.

**Signature moves (two, as Mosaic asks):**

1. *Structural* — the **proof instrument**: a readout for one real unit (three live mutants, three
   kills, the merge) and, in section 02, the **Adversary's bench**, where you pick a test, inject the
   second live mutant (`>=` → `>` on line 8 of `shipping.ts`) and watch the test kill it or survive it.
2. *Behavioural* — the bench is honest arithmetic, not an animation: it runs the real function and
   the mutated function in the page, evaluates both tests' cases, and reports `KILLED → PROVEN` or
   `SURVIVED → NEEDS-HUMAN` with the actual values; the result is a `role=status` live region.

## Reference study — hermesagent.com

Captured 21 Dec 2026 with Chromium at 1440×900 (mobile metrics attempted at 390×844; the site's own
layout viewport dominated in capture). Observed values, computed styles and screenshots:
`../rea/ref/hermes-*.png`, `../rea/ref/hermes-observations.json`; the Mosaic study output:
`mosaic_study` → `status: studied, confidence: high`.

| Observed in the reference | Why it works | Principle we kept | What we refused to copy |
|---|---|---|---|
| Saturated blue field `rgb(0,0,194)` over a full-bleed hero; light paper section later; FAQ on paper | one loud ground + one quiet band gives the page a pulse | alternate one loud ground with one quiet paper band | the electric blue, the exact section order |
| H1 Oswald 200 at 120 px, line-height 1.08, tracking −3.6 px; headings 80 px; body 15.6 px; micro labels 14 px uppercase, tracking 1.4 px | enormous light display against small body creates confidence; numbered `01 CONNECT` index gives editorial rhythm | oversized display (~4.9 rem, tracking −0.035 em) against a 15–17 px body; numbered section index; uppercase mono micro-labels | Oswald, Aeonik/Mona, their sizes |
| A radial line-art burst behind the hero; blue duotone halftone images | one ornament, derived from the subject | a dial of 90 ticks (every 5th major, three lit arcs) as the only ornament — an instrument, not a sun | the starburst, the halftone art |
| Solid pill CTA + quiet text link in a centred hero; product screenshot peeking at fold | one action, one escape hatch, proof immediately visible | solid rectangular CTA + underlined mono link; the proof instrument sits at the fold | the rounded pill, the screenshot |
| FAQ accordion on paper; features as 01–06 index rows with short paragraphs | native disclosure, scannable rhythm | native `<details>` accordion; roles as a numbered ledger (01–05) | their copy, their feature grid |

**New move (the originality contract):** *the page itself goes from night ink to morning paper, and
the reader can inject a mutant at the Adversary's bench to see a test keep or lose its job.*

**Not copied:** no Hermes assets, fonts, copy, wordmark, colours or layout. Typography here is a
serif display (`DejaVu Serif`/Iowan/Georgia) + grotesk body + mono utility — a different voice from
the reference. The only similarity is the relational rhythm and the editorial habits above.

## Design system

**Concept:** Mosaic Design direction "The Signal Room" (mosaic_design, overall 9.0): a live instrument
panel with one signal and a readable source rail; action = inspect.

**Tokens** (`:root` in `index.html`; ratios computed against the effective background):

| Role | Token | Value | Check |
|---|---|---|---|
| Night ground | `--night` | `#0a0c0f` | — |
| Panel | `--panel` / `--panel-2` | `#101319` / `#0d1015` | — |
| Ink | `--ink` | `#f0eee5` | 16.8 on night |
| Muted | `--muted` | `#a5a8ad` | 8.2 on night, 7.8 on panel |
| Lamp accent | `--lamp` | `#ffb454` | 11.1 on night |
| Killed / alive | `--alive` | `#9fe870` | 13.3 on night |
| Survived / dead | `--dead` | `#ff8470` | 8.2 on night |
| Paper | `--paper` / `--paper-2` | `#f1ece0` / `#f7f3e8` | — |
| Paper ink | `--paper-ink` | `#1a1916` | 14.9 on paper |
| Paper muted | `--paper-muted` | `#585549` | 6.3 on paper |
| Paper accent | `--paper-accent` | `#8a4b0a` | 5.8 on paper (links/focus) |

**Type:** display `DejaVu Serif, Iowan Old Style, Georgia, serif` (weight 400, clamp 2.5→4.9 rem,
tracking −0.035 em, line-height 0.97); body `DejaVu Sans, Helvetica Neue, Arial` 17 px / 1.55, measure
≤ 62 ch; utility `DejaVu Sans Mono, JetBrains Mono, ui-monospace` for labels, code, ledgers and
tabular numerals. Three families only, zero external fonts (system stack; `font-display` N/A).

**Layout:** 12-col grid, max 1280 px, gutter `clamp(18px, 3.4vw, 44px)`; asymmetry in the hero
(1.12 fr copy / 0.88 fr instrument); ledger rows on hairlines; paper band uses a 32 px ruled-line
background. **Radius** 2 px. **Material:** ruled paper + ink/hairline; no glass, no gradients.

**Motion:** feedback 160 ms, scene 520 ms via `--ease`; only the bench's readout/operator/badge change
state. `prefers-reduced-motion: reduce` kills all transitions and transforms; the page reads without
JS (bench falls back to static copy, the instrument, report and evidence are plain HTML).

**Not doing:** no purple gradient, no glass cards, no three identical feature cards, no fake metrics
or logos, no hover-only content, no webfont download, no analytics, no scroll-jacking.

## Content contract (`data-slot`)

`brand` · `headline` · `thesis` · `action` · `inventory` (367 / 284 / 3-of-3 stats) · `proof` (the live
instrument) · `constraints` (status card: verified / code-tested / not done / 71%). Constants used:
`367` units, `284` with mutable sites (83 zero-site), `33.6 s` → `9 tests` → `3/3` killed → PR #101,
`109` fleet tests in `10` files, crash-resume OK, fixture shift 1 merged + 1 parked in `135.7 s`,
audit 1 blocker + 6 findings fixed, completeness 71 % (core 98 · security 92 · cloud 60 · submission 25).
Provenance footnotes sit next to the receipts (verbatim report + `runs-verify-3`).

## The Adversary's bench — how it works

- Shows `shippingCents` lines 5–11 from `target-testbed/src/pricing/shipping.ts` verbatim.
- Healthy implementation and the mutant `mut-1de4b449c6` (line 8, `>=` → `>`) both live in the script.
- Tests: **Boundary** (0, 1999, 2000, 4999, 5000, 5000+express) and **Weak** (`typeof` + `shippingCents(50)`).
- Baseline check passes for both on healthy code (the trap). With the mutant injected:
  - Boundary → `shippingCents(5000)` returns 299 ≠ 0 → **KILLED**, verdict **PROVEN**.
  - Weak → every case still passes → **SURVIVED**, verdict **NEEDS-HUMAN** (bounce, then park after 3 passes).
- Counters (`injected / killed / survived / verdict`), the operator token, the mutant badge and the
  button's `aria-pressed`/label all update; the readout is `role="status" aria-live="polite"`.

## Validation

See `VALIDATION.md` for the full record. Summary at 21 Dec 2026:

| Gate | Tool | Result |
|---|---|---|
| Static checks | `python3 site/validate.py` | **48 / 48 pass** |
| Browser E2E | `site/e2e_check.py` (Playwright, Chromium) | **26 / 26 pass** |
| Mosaic visual gate | `mosaic visual --target site/index.html` | **16 / 16 gates, visual_guarantee true**, 0 blockers (soft: 26 controls < 44 px) |
| Mosaic audit | `mosaic audit` | **100**, 0 findings |
| Mosaic critique | `mosaic critique` | **100, pass**, 0 findings |
| Mosaic score | `mosaic score` | **8.7, ship** (design 9 · usability 10 · creativity 7 · content 10 · originality 6) |
| Fleet tests | `npm test` | **109 tests / 10 files pass**, tsc clean |

`mosaic score` still reports `reference_studies: 0` because its CLI takes no references; the study
itself is above and in `../rea/ref/`. The score is a text heuristic — the rendered gates above and
the screenshots in `evidence/` are the visual evidence.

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
