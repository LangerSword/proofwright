---
title: "Environment template"
kicker: "Configuration"
description: "Every PROOFWRIGHT_* switch, the cloud credentials the live gate needs, and the fixture/simulation seams."
order: 10
---
The committed template for `.env`. Copy it to `.env` and fill only what you need — fixture
mode runs with no key.

```bash
# Proofwright — environment template. Copy to .env and fill in; never commit real values.
# All variables are optional: with none set the fleet runs in keyless local mode
# (fixture author + local proof gate) against ../target-testbed.

# --- target repo (Scout builds the unit queue from its coverage) -------------------------
PROOFWRIGHT_TARGET=../target-testbed
# PROOFWRIGHT_COVERAGE=../target-testbed/coverage/coverage-final.json

# --- model + coding agent ----------------------------------------------------------------
# OpenAI-compatible endpoint and key for Tirion. If unset, the worker reads
# PROOFWRIGHT_LLM_KEY_FILE or the Hermes auth file at PROOFWRIGHT_AUTH_JSON.
# PROOFWRIGHT_LLM_BASE_URL=https://inference-api.nousresearch.com/v1
# PROOFWRIGHT_LLM_KEY=...
# PROOFWRIGHT_LLM_KEY_FILE=/run/secrets/proofwright_llm_key
# PROOFWRIGHT_LLM_MODEL=deepseek/deepseek-v4.1-flash-1214
# PROOFWRIGHT_MODEL=deepseek/deepseek-v4.1-flash-1214   # model for the Omega roles (default: same)
# PROOFWRIGHT_AUTH_JSON=/opt/data/auth.json
# TIRION_BIN=/opt/data/.local/bin/tirion
# PROOFWRIGHT_AUTHOR_TIMEOUT_MS=420000
# PROOFWRIGHT_AUTHOR_MODE=tirion        # tirion (real) | fixture (keyless rehearsal only)

# --- gates -------------------------------------------------------------------------------
# PROOFWRIGHT_GATE=local                # local | cloud; auto → cloud when the 4 vars below are set
# PROOFWRIGHT_BASE_BRANCH=main
# SONAR_TOKEN=...
# SONAR_HOST_URL=https://sonarcloud.io
# SONAR_PROJECT_KEY=proofwright-target
# GITHUB_TOKEN=...                      # fine-grained PAT: Contents RW, Pull requests RW, Issues RW, Checks R
# GITHUB_REPO=owner/proofwright-target
# PROOFWRIGHT_GATE_TIMEOUT_MS=300000
# PROOFWRIGHT_GATE_POLL_MS=10000

# --- durable state -----------------------------------------------------------------------
# PROOFWRIGHT_RUNS=./runs

# --- test seams (fixture/simulation only; keep unset for real runs) ----------------------
# PROOFWRIGHT_FIXTURE_DELAY_MS=0
# PROOFWRIGHT_SIMULATE_GATE_FAIL=&lt;unitId&gt;   # makes the local gate pretend SonarQube failed
```
