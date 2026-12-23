# Security Policy

## Supported versions

Proofwright is an actively developed hackathon project. Security fixes land on `main` (the only supported
line).

## Reporting a vulnerability

Please report security issues **privately** — do not open a public issue, and never paste tokens, keys,
`.env` files, auth JSON or other credentials into an issue, PR, discussion or screenshot.

1. Open the repository's **Security** tab on GitHub and click **Report a vulnerability** (GitHub Security
   Advisories). That channel is private between you and the maintainer.
2. Include what you did, what happened, what you expected, and the smallest reproduction you can share.
3. Redact anything secret before you attach logs.

**What to expect:** an acknowledgement on a best-effort basis (usually within 72 hours), a triage
decision, and coordinated disclosure with you before any public write-up. There is no bug bounty.

## Scope

In scope:

- the fleet runtime (`src/`), CLI tools and scripts (`scripts/`), workflow templates (`templates/`) and
  example CI configuration (`.github/workflows/`);
- the static site and its build scripts (`site/`);
- credential handling, the loopback proxy (`src/workers/llm-proxy.ts`) and the target-repo trust boundary.

Out of scope:

- vulnerabilities that require the fleet to already run against a repo you do not trust (see below);
- issues in third-party services (GitHub, SonarQube Cloud, Omega, Tirion, model providers) — report those
  to their vendors;
- findings with no security impact (typos, style, documentation wording).

## Security model in brief

- **The target repo is untrusted input.** Repo content (comments, test names, fixture strings) is treated
  as data, never instructions. Unit ids and paths are validated before they become branch names or file
  paths.
- **Only evidence decides.** LLM prose is a self-report; merges require mutation proof and a green
  SonarQube Cloud PR gate, re-checked inside `merge_pr`. `main` branch protection enforces `test + sonar`.
- **The fleet writes tests, not source.** Inside the target repo the fleet only adds `test/proofwright/`
  files; tracked edits and untracked files anywhere else are reverted and fail the pass.
- **Secrets stay in environment variables.** Tokens never appear in argv, URLs, logs or test processes.
  The GitHub token is passed to git through a throwaway `GIT_ASKPASS` helper; git errors are redacted;
  target tests run with an allowlisted environment.
- **`.env` is gitignored.** `.env.example` lists names only. The loopback proxy binds `127.0.0.1` only.
- **Vitest executes repository code.** Only run Proofwright against repositories you already trust to run
  in CI, with the same privileges you give your CI.

The full threat model — assets, trust boundaries, controls (marked verified/unverified) and residual
risks — is in [`docs/SECURITY.md`](docs/SECURITY.md). An independent adversarial review of the fleet and
the sample testbed is in [`docs/audit-independent.md`](docs/audit-independent.md).

## Safe harbour

We welcome good-faith research that respects this policy: test only against repositories and accounts you
own or have permission to use, do not exfiltrate data, do not run denial-of-service tests against shared
infrastructure, and give us a reasonable chance to fix an issue before publishing.
