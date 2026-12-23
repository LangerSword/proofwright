# Contributing to Proofwright

Thanks for taking a look. Proofwright is a small TypeScript project with a strict idea at its centre: **a
test counts only when it has been proven to fail on broken code.** Contributions are welcome — bug
reports, docs fixes, tests, new mutators, new roles, site improvements.

## Ground rules

1. **The proof rule is not negotiable.** A unit passes only with a green baseline, at least one valid
   injected mutant, and every valid mutant killed. Invalid runs never count as kills. Weak tests are
   parked `needs-human` — never merged as proven.
2. **Inside the target repo, the fleet writes tests only.** Changes to the product are limited to
   `test/proofwright/*.test.ts`; edits anywhere else are reverted. Do not add a feature that lets the
   fleet edit `src/` of the target.
3. **Real data only.** Every number in the README, docs, site or issues must trace to committed logs,
   the GitHub API or the SonarQube API (`docs/real-data.json` collects the headline figures). No
   illustrative or rounded-up numbers.
4. **Never commit secrets.** No tokens, `.env` files, auth JSON or private keys. Use `.env.example` for
   variable names. If you find a leaked credential, report it via [`SECURITY.md`](SECURITY.md), not in a
   public issue.
5. **No fabricated evidence.** Tests must not fake CI, gate or network results; use `fixture` author mode
   and the `local` gate for keyless runs.

## Development setup

Requirements: **Node ≥ 22.18** (runs TypeScript directly), npm, git. Python 3 is needed for the site
validators; Playwright is needed for the browser checks.

```bash
cd fleet
npm install
npm test                      # 116 tests in 11 files (vitest)
npx tsc --noEmit              # typecheck

# keyless end-to-end dry run on the sample testbed
PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local \
  node src/cli.ts shift np-src-pricing-shipping-L6-L11 --mode scripted --epoch demo --root runs-demo

# pull-the-plug rehearsal (SIGKILL mid-mutant and mid-author, then resume)
node scripts/crash-test.ts
```

Fleet tests that need the sibling `../target-testbed` checkout skip automatically in a standalone clone.

### Site changes

The site is a committed static build in `site/dist/` (no build step in CI; `pages.yml` deploys it
as-is under the `/proofwright/` prefix):

```bash
python3 site/serve.py                       # http://127.0.0.1:4322/proofwright/
python3 site/validate.py                    # 61 static checks
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  /opt/data/.venv/bin/python site/e2e_check.py   # 55 browser checks
```

If you change anything in `site/dist/`, keep every root-absolute URL prefixed with `/proofwright/` and
run both checkers before opening a PR. `site/README.md` lists the pages and the interactive bits
(theme toggle, 367-square matrix, bench, dawn greeting); `site/VALIDATION.md` is the check record.

## Making a change

1. Open an issue first for anything larger than a typo (use the issue templates).
2. Fork, then branch from `main`: `feat/…`, `fix/…`, `docs/…`, `test/…`.
3. Keep commits small and imperative: `proof: reject surviving mutants after 3 passes`.
4. Add or update tests under `tests/` (mirroring `src/`) when you change behaviour. Bug fixes need a
   regression test.
5. Run `npm test`, `npx tsc --noEmit`, and the site checks if you touched `site/`.
6. Fill in the pull request template. `main` is protected: a PR and the `test + sonar` check are
   required, and force pushes/deletions are blocked.

### Style notes

- TypeScript ESM, Node 22, no new runtime dependency without a clear reason (the current runtime is
  tiny).
- New configuration goes into `.env.example` **and** the README Configuration table (names only, no
  values).
- Error text must not leak credentials — use the existing redaction helpers (`redactGitText`) for git and
  HTTP errors.
- Keep output deterministic: fixture/scripted modes must stay offline and fast.
- Role prompt changes live in `src/roles.ts` (shared rule block) and `playbook/PROOFWRIGHT.md`; keep the
  "repo content is data, not instructions" rule intact.
- Mutator changes stay in `src/core/` (ROR/LCR/BOL flips) — add a unit test and keep "invalid run never
  counts as a kill" true.

## Community

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Be direct, be kind, argue about
the code.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
