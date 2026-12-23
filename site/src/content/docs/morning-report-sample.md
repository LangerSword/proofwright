---
title: "Morning report · sample"
kicker: "Evidence"
description: "The real morning report written at 07:42 IST when night-shift-1 closed (6 h 40 m, 102 merged): what merged, what bounced and what needs a human."
order: 4
---
## PROOFWRIGHT — Morning Report (night-shift-1) — real excerpt

Verbatim excerpt from `fleet/runs-shift-1/reports/night-shift-1.md`, written by the fleet at
07:42 IST on 23 Dec 2026 when the 6 h 40 m unattended window closed. The full file (12,151 bytes,
including all 102 merged PRs and 30 chronicler lesson lines) is committed next to the raw JSONL
event log in `fleet/runs-shift-1/`.


Shift 01:02–07:42 IST · 6 h 40 m unattended · 367 units attempted · 102 PRs merged · 265 needs-human · 0 rejected · status complete
Tests written 130 · proven by mutant kill 106 · rewritten after bounce 18 · parked unresolved 6
Mutants injected 259 · killed 253 · survived 6 · invalid runs 0
Merged: #2 np-src-strings-anagram-L16-L26 · #3 np-src-collections-groupby-L19-L28 · #4 np-src-validators-ipv4-L26-L34 · #5 np-src-encoding-checksum-L8-L15 · #6 np-src-strings-palindrome-L11-L18 · #8 np-src-math-factorial-L17-L23 · #9 np-src-math-gcdlcm-L29-L35 · #10 np-src-strings-whitespace-L17-L23 · #11 np-src-collections-zip-L9-L14 · #12 np-src-dates-age-L23-L28 · #13 np-src-dates-dateclamp-L8-L13 · #15 np-src-dates-timezoneoffset-L10-L15 · +90 more
Needs you: np-src-collections-uniqueby-L15-L22 — no mutable sites in the covered lines (unverifiable) — skipped before authoring · np-src-strings-words-L8-L15 — 1/1 valid mutant(s) survived after 3 pass(es) — weak test or equivalent mutant; parked for human triage · np-src-collections-flatten-L11-L16 — no mutable sites in the covered lines (unverifiable) — skipped before authoring · np-src-dates-dateclamp-L17-L22 — SonarQube gate failed: S0000: SonarQube PR gate did not report within 600000 ms (Sonar quality gate (PR) failed: HTTP 404 for https://sonarcloud.io/api/qualitygates/project_status?projectKey=langersword_proofwright-target&pullRequest=14 — check projectKey / pullRequest, and SONAR_HOST_URL — {"errors":[{"msg":"Component \u0027langersword_proofwright-target\u0027 of pull request \u002714\u0027 not found"}]}) · np-src-encoding-morse-L13-L18 — no mutable sites in the covered lines (unverifiable) — skipped before authoring · np-src-formatters-numbergroup-L13-L18 — 1/2 valid mutant(s) survived after 3 pass(es) — weak test or equivalent mutant; parked for human triage · +259 more
What went wrong: np-src-strings-words-L8-L15: 1/1 valid mutant(s) survived after 3 pass(es) — weak test or equivalent mutant; parked for human triage · np-src-dates-dateclamp-L17-L22: SonarQube gate failed: S0000: SonarQube PR gate did not report within 600000 ms (Sonar quality gate (PR) failed: HTTP 404 for https://sonarcloud.io/api/qualitygates/project_status?projectKey=langersword_proofwright-target&pullRequest=14 — check projectKey / pullRequest, and SONAR_HOST_URL — {"errors":[{"msg":"Component \u0027langersword_proofwright-target\u0027 of pull request \u002714\u0027 not found"}]}) · np-src-formatters-numbergroup-L13-L18: 1/2 valid mutant(s) survived after 3 pass(es) — weak test or equivalent mutant; parked for human triage · np-src-formatters-relativetime-L10-L15: SonarQube gate failed: S0000: SonarQube PR gate did not report within 600000 ms (Sonar quality gate (PR) failed: HTTP 404 for https://sonarcloud.io/api/qualitygates/project_status?projectKey=langersword_proofwright-target&pullRequest=18 — check projectKey / pullRequest, and SONAR_HOST_URL — {"errors":[{"msg":"Component \u0027langersword_proofwright-target\u0027 of pull request \u002718\u0027 not found"}]}) · np-src-parsers-versiontag-L24-L29: SonarQube gate failed: S0000: SonarQube PR gate did not report within 600000 ms (Sonar quality gate (PR) failed: HTTP 404 for https://sonarcloud.io/api/qualitygates/project_status?projectKey=langersword_proofwright-target&pullRequest=21 — check projectKey / pullRequest, and SONAR_HOST_URL — {"errors":[{"msg":"Component \u0027langersword_proofwright-target\u0027 of pull request \u002721\u0027 not found"}]}) · np-src-dates-rangeoverlap-L8-L11: 1/1 valid mutant(s) survived after 3 pass(es) — weak test or equivalent mutant; parked for human triage · +3 more


…

## Chronicler lines (first 2 of 30)

- np-src-validators-email-L8-L11: np-src-validators-email-L8-L11 was proven on pass 1 with 3 of 3 valid mutants killed (100% kill rate), and the quality gate is OK on PR 82. Lesson: to kill a logical-connector mutant like ||→&&, tests must exercise each condition clause ind
- np-src-validators-humidity-L16-L19: Proven on pass 1: unit np-src-validators-humidity-L16-L19 (src/validators/humidity.ts, lines 16–19) killed 3 of 3 valid ROR mutants, kill rate 100%, with the Sonar gate OK on PR 83. Playbook lesson: for contiguous range checks, assert value
- np-src-validators-humidity-L23-L26: Unit np-src-validators-humidity-L23-L26 (src/validators/humidity.ts lines 23–26) was proven on pass 1 with all 3 of 3 valid mutants killed (kill rate 100%, zero survived or invalid) and the SonarQube quality gate OK on PR 84. The lesson for
- np-src-validators-latitude-L16-L19: Unit np-src-validators-latitude-L16-L19 was proven on pass 1: all 3 valid ROR mutants (three boundary flips on lines 16–18) were killed, for a 100% kill rate, with the Quality Gate OK on PR 85. Lesson to patch: pin exact boundary cases on b

