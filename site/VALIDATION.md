# Site validation record — dawn edition (23 Dec 2026)

The site in `dist/` was replaced with the redesigned build ("Tests that catch bugs while you sleep"
with the interactive dawn footer). Two checkers ship with it, both self-contained:

## Static checks — `python3 site/validate.py` → **55/55 passed**

- all 17 pages exist (index, 404, bench, receipts, faq, docs index + 10 docs, morning-report)
- every page: `<!DOCTYPE html>`, `lang="en"`, `<title>`, meta description, exactly one `<h1>`, one canonical
- root-absolute URLs carry the `/proofwright/` prefix; every local link/asset resolves under `dist/`
- CSS `url()` references prefixed and present; four font families bundled (Oswald, Mona Sans, Pacifico, Pirata One)
- favicon, apple-touch-icon, 192/512 icons, `og.png` (1200×630), `robots.txt`, valid manifest with icons
- every `<img>` has `alt`; 404 is `noindex`
- real run numbers present: home `264 / 1,757 / 367 / 103`; receipts `646 / 754 / 1,920`; no placeholder copy
- matrix: five legend groups (264 + 83 + 17 + 2 + 1 = 367) and the square template
- bench: inject control, readout, verdict, console, Boundary/Weak test inputs
- dawn greeting: `#greetWord` button, the five words (`dev! tester! reviewer! operator! sleeper!`),
  click handler, `.greeting .gw` styles + pop animation, sticker-hop animation, reduced-motion rule,
  four stickers, old `<em>` selector gone
- theme: `data-theme` toggle + dark tokens + `localStorage` persistence
- docs index links all ten documents; morning-report keeps its own CSS and prefixed links
- back-to-top + footer links; total payload under 3 MB

## Browser checks — `site/e2e_check.py` → **44/44 passed**

Playwright (headless Chromium) serves `dist/` at the `/proofwright/` path on a random port and checks:

- all nine sampled pages load 200 with the right titles
- home `<h1>` is "Tests that catch bugs while you sleep"; Pirata One + Pacifico report loaded
- header links prefixed; theme toggle flips light → dark with a different background, survives reload, flips back
- matrix renders **367** squares; selecting "Tested and merged" dims exactly the other 103; clicking again restores
- refund plate: four steps; step 1 shows "Day 30 has no test"; step 4 ends "…PR #254 merged"
- **dawn greeting**: starts `dev!`, five clicks cycle `tester! → reviewer! → operator! → sleeper! → dev!`,
  `pop` + `boing` classes set, Enter advances the word, `aria-label` follows, footer report link returns 200,
  four stickers and `.arrived` state on scroll
- bench: two test choices, inject → verdict + log change, `aria-pressed` true
- docs index links ≥10, every one returns 200; morning-report keeps its Oswald headline and prefixed routes
- mobile 390×844: no horizontal overflow, menu opens/closes, greeting click cycles on touch viewport
- zero failed requests and zero JavaScript/console errors across the whole run
