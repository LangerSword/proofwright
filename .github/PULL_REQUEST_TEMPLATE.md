## What this changes

<!-- one or two sentences -->

## Why

<!-- the problem, issue link or evidence (real logs/API output only) -->

## Checks

- [ ] `npm test` passes
- [ ] `npx tsc --noEmit` is clean
- [ ] Site validators run if `site/` changed (`npm run build`, `python3 validate.py`, `e2e_check.py`)
- [ ] No secrets, tokens or `.env` content added
- [ ] Numbers in docs/site/README trace to real logs or API output (`docs/real-data.json`)
- [ ] A test was added or updated for behaviour changes
