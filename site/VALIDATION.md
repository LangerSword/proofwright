# Site validation record — dawn edition + polish (23 Dec 2026)

The site in `dist/` is the redesigned build ("Tests that catch bugs while you sleep" with the
interactive dawn footer) plus the polish layer `_astro/polish.css` + `_astro/polish.js` loaded on all
17 pages. Two checkers ship with it, both self-contained:

## Static checks — `python3 site/validate.py` → **61/61 passed**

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
- **polish layer**: `polish.css` + `polish.js` exist and load on all 17 pages; full-bleed
  `.sheet{max-width:none}` override; progress / reveal / view-transition / reduced-motion /
  sticker-bob / dawn-aurora rules; greeting letter-wave + `.sr-only` fallback; JS drives progress,
  reveals, spotlight, count-ups and letters

## Browser checks — `site/e2e_check.py` → **55/55 passed**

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
- **polish**: at 2200px `.sheet` is full viewport width (no side gutters) with no horizontal overflow;
  scroll-progress hairline exists and scales with scroll; hero spotlight sets `--hero-x`; pointer over
  the hero window sets tilt `--tx/--ty`; ≥10 reveal elements all resolve `.pw-in` after scrolling;
  greeting wraps ≥10 letters for the hover wave; stickers idle-bob; receipts count-up settles on
  `367 / 264 / 3/3 / 116`; reduced-motion context shows 0 reveal-hiders, no progress bar, no float
- zero failed requests and zero JavaScript/console errors across the whole run

## Visual review (screenshots, 23 Dec 2026)

Checked at 1440×900 (hero / mid / matrix / footer), 2200×1000 (FAQ + scrolled) and 390×844
(hero / mid / footer): the full-bleed layout removes the old blue side frame; "Good morning," stays
ink-coloured while the red script word cycles on click; stickers bob gently and hop on click; reveals
leave no hidden or blank content.
