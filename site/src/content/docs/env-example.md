---
title: "Environment template"
kicker: "Configuration"
description: "Every NIGHT_PROOF_* switch, the cloud credentials the live gate needs, and the fixture/simulation seams."
order: 10
---
The committed template for `.env`. Copy it to `.env` and fill only what you need — fixture
mode runs with no key.

```bash
# Night Proof — environment template. Copy to .env and fill in; never commit real values.
# All variables are optional: with none set the fleet runs in keyless local mode
# (fixture author + local proof gate) against ../target-testbed.

# --- target repo (Scout builds the unit queue from its coverage) -------------------------
NIGHT_PROOF_TARGET=../target-testbed
# NIGHT_PROOF_COVERAGE=../target-testbed/coverage/coverage-final.json

# --- model + coding agent ----------------------------------------------------------------
# OpenAI-compatible endpoint and key for Tirion. If unset, the worker reads
# NIGHT_PROOF_LLM_KEY_FILE or the Hermes auth file at NIGHT_PROOF_AUTH_JSON.
# NIGHT_PROOF_LLM_BASE_URL=https://inference-api.nousresearch.com/v1
# NIGHT_PROOF_LLM_KEY=...
# NIGHT_PROOF_LLM_KEY_FILE=/run/secrets/nightproof_llm_key
# NIGHT_PROOF_LLM_MODEL=deepseek/deepseek-v4.1-flash-1214
# NIGHT_PROOF_AUTH_JSON=/opt/data/auth.json
# TIRION_BIN=/opt/data/.local/bin/tirion
# NIGHT_PROOF_AUTHOR_TIMEOUT_MS=420000
# NIGHT_PROOF_AUTHOR_MODE=tirion        # tirion (real) | fixture (keyless rehearsal only)

# --- gates -------------------------------------------------------------------------------
# NIGHT_PROOF_GATE=local                # local | cloud; auto → cloud when the 4 vars below are set
# NIGHT_PROOF_BASE_BRANCH=main
# SONAR_TOKEN=...
# SONAR_HOST_URL=https://sonarcloud.io
# SONAR_PROJECT_KEY=night-proof-target
# GITHUB_TOKEN=...                      # fine-grained PAT: Contents RW, Pull requests RW, Issues RW, Checks R
# GITHUB_REPO=owner/night-proof-target
# NIGHT_PROOF_GATE_TIMEOUT_MS=300000
# NIGHT_PROOF_GATE_POLL_MS=10000

# --- durable state -----------------------------------------------------------------------
# NIGHT_PROOF_RUNS=./runs

# --- test seams (fixture/simulation only; keep unset for real runs) ----------------------
# NIGHT_PROOF_FIXTURE_DELAY_MS=0
# NIGHT_PROOF_SIMULATE_GATE_FAIL=&lt;unitId&gt;   # makes the local gate pretend SonarQube failed
```
