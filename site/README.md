# Proofwright — the site

The public site for Proofwright ("Tests that catch bugs while you sleep"), served at
https://langersword.github.io/proofwright/ from the committed static build in `dist/`.

## What is in it

- **Home** — blue hero ("Tests that catch bugs while you sleep"), a dawn-sky app window showing the
  real morning report (264 of 367 merged, 103 parked), the proof rule, **What merged overnight?**
  with a **367-square matrix** you can filter by group (Tested and merged 264 · No operator to change
  83 · A mutation survived three attempts 17 · Test generation failed 2 · SonarQube timed out 1), the
  refund-policy example (PR #254) with a four-step plate (Day 30 has no test → accepted → bug caught →
  source restored · PR #254 merged), and install notes.
- **The Adversary's bench** (`/bench/`) — inject a real mutant into the shipping rule (Boundary or
  Weak test), watch the readout and console verdict, and see why a passing test can still be weak.
- **Receipts** (`/receipts/`) — the run numbers with the real logs/PRs behind them.
- **FAQ** (`/faq/`), **Docs** (`/docs/` — 10 rendered documents), a branded **404**, and the restored
  **Morning Handover** at `/morning-report/`.
- **Dawn footer** — "Good morning, dev!" with four stickers (moon, sun, coffee, check). Inspired by
  damru.fly.dev's script-word footer: **click the red script word (or press Enter on it) and it cycles
  through `dev! → tester! → reviewer! → operator! → sleeper!`**, popping and hopping the stickers;
  it respects `prefers-reduced-motion`.
- **Light/dark theme** toggle in the header, persisted in `localStorage` (`proofwright.theme`).
- Four self-hosted Fontsource families: Oswald Variable, Mona Sans Variable, **Pacifico** and
  **Pirata One** (the blackletter "Good morning," line) — see `LICENSES.md`.
- Original 1-bit halftone art (`dist/art/*.png`), sticker SVGs, `engraving.webp`, favicons, PWA
  icons, `og.png` (1200×630), `manifest.webmanifest`, `robots.txt`.
- **Polish layer** (`dist/_astro/polish.css`, `dist/_astro/polish.js`, loaded on all 17 pages):
  full-bleed `.sheet` override (no side gutters), scroll-progress hairline, hero cursor spotlight +
  sky parallax + window tilt, refund-plate glare, staggered scroll reveals, stat count-ups, greeting
  letter-wave hover (with `sr-only` copy), idle sticker bob + click hop, sunrise aurora, CTA shine
  sweeps, document view transitions — all disabled under `prefers-reduced-motion: reduce`.

## Layout

```
site/
  dist/            the deployed static site (17 pages, ~1.9 MB), committed
  validate.py      61 static checks (paths, prefix, links, fonts, content truth, greeting, theme, polish)
  e2e_check.py     55 headless-Chromium checks (serves dist under /proofwright/ on a random port)
  serve.py         tiny local preview server on http://127.0.0.1:4322/proofwright/
  README.md        this file
  VALIDATION.md    validation record
  LICENSES.md      font + artwork licenses
```

The build is deployed **as-is** by `.github/workflows/pages.yml` (upload `site/dist` → deploy-pages);
there is no build step or site dependency install in CI. Every root-absolute URL in the build is
prefixed with `/proofwright/` so the static files work on GitHub Pages' project path.

The `/morning-report/` route comes from the previous build and keeps its own stylesheet
(`_astro/Base.hOJ5iiqu.css`, `_astro/morning-report.BOWXM0O4.css`) so the handover page linked from the
submission form keeps working under the new design.

## Preview + checks

```bash
python3 site/serve.py                       # http://127.0.0.1:4322/proofwright/
python3 site/validate.py                    # 61/61 static checks
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  /opt/data/.venv/bin/python site/e2e_check.py   # 55/55 browser checks
```
