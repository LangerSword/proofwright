# VIDEO-README — "One Night, Proven."
### Director's cut for the Proofwright demo video (≤ 3:00, target 2:52)

This is the README I'd want if I were recording it myself. It assumes you record on your own
machine with local Hermes (screen capture of terminal + browser), then cut it together. Every shot
below is backed by a real file in this repo; the visual style is already built for you in
`fleet/evidence/video/stat-slam.html` (12 motion cards, captured full-screen).

**Taste direction — read this first.** Quiet confidence, not a hype reel. No stock "AI robot"
footage, no fake dashboards, no zooming logos. The flex is the footage: a real headless agent, real
mutants dying, a real SonarQube gate, a real SIGKILL resume, a real morning report. Let the numbers
hit hard, keep everything else still. Palette is the site's: electric blue `#0000f2`, paper `#f2f2f2`,
ink `#1a1a1a`, yellow `#ffd84d` for accents only. Music low and pulsing; silence is a tool (use it at
the SIGKILL). Burned-in captions on every card so the video works with sound off.

---

## 1. Asset map (everything is ready)

| Asset | Path | How to use it |
|---|---|---|
| **Motion cards (12 scenes, 16:9)** | `fleet/evidence/video/stat-slam.html` | Open in Chrome → F11 fullscreen at 1920×1080. Auto-plays all 12 cards in 44 s. `←/→` step, `Space` pause, `R` restart, `?slide=6&pause=1` freezes card 6. Burned-in caption bar on every card. Record one continuous pass, then cut scenes to the timeline (§3). |
| **Cue sheets (real log lines, numbered)** | `fleet/evidence/video/cues/cue-0*.txt` | Open in a clean terminal: `cd /opt/data/night-proof/fleet && cat evidence/video/cues/cue-02-tirion-unit.txt` and record. Each line is prefixed with its real line number in the log. |
| **Shift console (source of truth)** | `fleet/runs-shift-1/console.log`, `fleet/runs-shift-2/console.log` | If you prefer scrolling the raw log instead of cue sheets. Landmarks: shift-2 line 5 `fan-out enabled`, 4971–5000 the PR #283 unit, shift-1 2491 & 2561–2569 the SIGKILL + resume. |
| **Morning reports** | `fleet/runs-shift-1/reports/night-shift-1.md`, `runs-shift-2/reports/night-shift-2.md` | Open in editor at the top: 367 attempted / 102 merged / 265 needs-human / 6 h 40 m; "Needs you" list; chronicler lines. |
| **Crash evidence** | `fleet/evidence/crash-demo-live-2.md` | Render/preview it for a 4-s proof insert: "SIGKILL sent at 2026-12-22T19:32:13Z … checkpoint superstep 4 … resuming from after_superstep checkpoint at superstep 4". |
| **Crash rehearsal you can run live** | `cd fleet && node scripts/crash-test.ts` | ~15 s, no credentials, prints `CRASH-RESUME OK` (SIGKILL mid-probe and mid-author). Great B-roll for the pull-the-plug beat. |
| **GitHub PR #283 (latest, parallel epoch)** | https://github.com/LangerSword/proofwright-target/pull/283 | Show: single file `test/proofwright/np-src-validators-port-L21-L21.pass1.test.ts`, green **test + sonar** checks, "Merged". |
| **GitHub PR #1 (first cloud merge)** | https://github.com/LangerSword/proofwright-target/pull/1 | Optional alt: the pricing boundary test, 3/3 mutants. |
| **SonarQube Cloud** | https://sonarcloud.io/project/overview?id=langersword_proofwright-target | Main branch gate **Passed**; recent analyses every merge. |
| **Site (run it locally)** | `cd fleet/site && python3 -m http.server 4322 --directory dist` | `/` (hero window, stack band + real shift log), `/bench/` (live mutant trial — click "Weak" to see it survive, "Boundary" to kill it), `/receipts/`, `/faq/`. |
| **Data appendix** | `fleet/docs/real-data.json` | Every number in the video is in here — check yourself before export. |

**Never on screen:** `fleet/.env`, `auth.json`, any token, `subagent-sessions.json`, `.env` values.
Terminal: clear screen first (`clear`), large font (20–24 pt), dark background, prompt helper so paths
don't expose anything. Browser: hide bookmarks bar, zoom 100 % (125 % for PR diffs if needed).

---

## 2. The idea in one line

> A test that passes while the code is broken is a lie — so we built a night crew that only merges
> tests proven against real injected bugs, and it actually ran for six hours while we slept.

The story arc: **problem → crew → Tirion at work → the gate → the honesty clause → pull the plug →
proof, not promises.** Every beat has real footage; no beat needs a voice to make sense, but a short
VO/caption line is written for each.

---

## 3. Shot-by-shot timeline (total 2:52 = 172 s, hard cap 3:00)

Times are for the final cut. Record slams in one pass; record terminal/browser shots separately so
you can trim. "Slam N" = card N in `stat-slam.html`.

| # | In–Out | Dur | Visual | On screen / VO (caption text) | Record it like this |
|---|---|---|---|---|---|
| 1 | 0:00–0:07 | 7 s | **HOOK.** Black screen, terminal cursor blinking. Type on screen: `a test passed. the code was broken.` Then a hard cut: `proofwright: not tonight.` | Caption: "A passing test can prove nothing." | Record terminal typing (one `echo` per line, or type in a scratch file). Or skip typing and open on Slam 2 if time is tight. |
| 2 | 0:07–0:10 | 3.2 s | **Slam 1** (title) | "PROOFWRIGHT — Tests that earn their merge." | Slam pass. |
| 3 | 0:10–0:14 | 3.4 s | **Slam 2** (problem) | "Coverage counts lines. Proof checks the test fails when the code is broken." | Slam pass. |
| 4 | 0:14–0:18 | 3.8 s | **Slam 3** (crew) | "Omega runs the supersteps. Tirion writes the tests. SonarQube is the only door to main." | Slam pass; you can overlay a quick 0.5 s flash of the five node workflow from README. |
| 5 | 0:18–0:30 | 12 s | **SHOT A — fan-out.** Terminal: `cat evidence/video/cues/cue-01-parallel-start.txt` (line 5: `fan-out enabled — 4 units in parallel (own worktree, branch and PR each)`). Slow 15 % push-in on that line, then cut to lines 6–8 showing three units starting. | Overlay chip: `--parallel 4 · own worktree · own branch · own PR`. | Use a terminal with the cue file open; scroll so line 5 is centre; add a yellow box in the edit. |
| 6 | 0:30–0:34 | 3.4 s | **Slam 4** (6 h 40 m) | "The window held for six hours forty. Nobody touched it." | Slam pass. |
| 7 | 0:34–0:38 | 3.4 s | **Slam 5** (--parallel 4) | "Four units at once. Each with its own worktree, branch and pull request." | Slam pass. |
| 8 | 0:38–1:02 | 24 s | **SHOT B — Tirion at work.** `cat evidence/video/cues/cue-02-tirion-unit.txt` (57 lines). Open at line 4971 `Tirion session … started`; scroll to 4983 `Tirion exited 0, wrote test/proofwright/np-src-validators-port-L21-L21.pass1.test.ts`; then 4987 baseline `survived (exit 0)`; then the **three KILLED lines (4988–4990)** — punch-in + yellow highlight each as it lands (time them ~0.8 s apart); then 4991 `verdict proven (3/3 valid killed)`; 4995 `gate … SonarQube PR gate OK`; 4997 `PR #283 merged on GitHub`. | Captions (small, bottom-left): "Tirion writes one test file" → "baseline: green" → "3 mutants injected" → **KILLED ×3** → "verdict: proven" → "SonarQube gate OK" → "PR #283 merged". | This is the heart of the video — give it the most care. Yellow boxes/highlights on KILLED, gate OK, merged. Keep cursor movement minimal and deliberate. |
| 9 | 1:02–1:06 | 3.6 s | **Slam 6** (264) | "264 pull requests. Not one merged without proof and a green gate." | Slam pass (counter animates). |
| 10 | 1:06–1:10 | 3.4 s | **Slam 7** (1,757) | "1,757 tests. The target goes from 163 tests to 1,920 passing." | Slam pass. |
| 11 | 1:10–1:14 | 3.4 s | **Slam 8** (646 / 754) | "754 real bugs injected. 646 killed. 0 invalid runs." | Slam pass. |
| 12 | 1:14–1:28 | 14 s | **SHOT C — the PR.** Browser: PR #283. Show: title, "Files changed 1" with the test file, the **test + sonar** check green, then scroll to the merge box showing **Merged** (don't click merge — it's already merged; just show it). Optional 2 s flash of the diff. | Chip: `1 file changed — test/proofwright/*.test.ts`. | Capture at 100 %; if the checks box is off-screen, zoom 110 % or crop in editing. |
| 13 | 1:28–1:40 | 12 s | **SHOT D — the gate.** SonarQube Cloud project overview: main branch **Passed**, then Activity/analyses list (one scan per merge), then open a PR analysis if quick. | Chip: `SonarQube Cloud · PR gate OK on every merged PR`. | Make sure the gate badge is readable in the first 3 s. |
| 14 | 1:40–1:44 | 3.8 s | **Slam 9** (103 parked) | "What didn't pass was parked, named and reported. 0 rejected. 0 smuggled in." | Slam pass. |
| 15 | 1:44–1:54 | 10 s | **SHOT E — the honesty clause.** Editor: `runs-shift-1/reports/night-shift-1.md` top (367 attempted · 102 merged · 265 needs-human · 0 rejected) then scroll to "Needs you" (weak test line `np-src-strings-words-L8-L15`, the 83 pre-screen). | Chip: `needs-human ≠ rejected · every parked unit explains itself`. | Editor light theme or dark; don't scroll fast. Hold 3 s on the needs-human list. |
| 16 | 1:54–1:58 | 4.2 s | **Slam 10** (SIGKILL @ superstep 4) | "We killed it mid-workflow. It resumed from the checkpoint and merged the PR." | Slam pass. |
| 17 | 1:58–2:12 | 14 s | **SHOT F — pull the plug.** Split into two takes: (a) `cat evidence/video/cues/cue-03-crash-resume.txt` — land on line `[crash-demo-2] … SIGKILL -> pids: 7408 …` then `resuming from after_superstep checkpoint at superstep 4` then `probe … KILLED` and `PR #56 merged` (10 s); (b) optionally run `node scripts/crash-test.ts` and catch `CRASH-RESUME OK` live (4 s, speed-ramp 2× if slow). | Captions: "SIGKILL at 19:32:13Z" → "same root relaunched" → "resumed at superstep 4" → "PR #56 merged". **Kill the music here; bring it back on the resume line.** | The dead-air moment makes it feel real. Don't fake it — both takes are real; the live script prints exactly what's in the log. |
| 18 | 2:12–2:16 | 3.8 s | **Slam 11** (405) | "The gate isn't a promise. Branch protection enforces it — an early merge was refused with a 405." | Slam pass. |
| 19 | 2:16–2:28 | 12 s | **SHOT G — enforced gate.** Terminal: `cat evidence/video/cues/cue-06-gate-protection.txt` — `early merge attempt -> 405 {"message":"Required status check \"test + sonar\" is expected."}`, then `merge after check -> 200 {"merged": true …}`. Optionally a 2 s cut to GitHub branches/settings showing the protection rule if you can show it without exposing anything. | Chip: `main is protected · PR + "test + sonar" required`. | |
| 20 | 2:28–2:36 | 8 s | **SHOT H — the site + bench.** Site `/bench/` live: click **Boundary** → "PROVEN — the mutant on line 8 is dead"; click **Weak** → "SURVIVED …". Then quick scroll of `/receipts/`. | Chip: `put a mutant on trial → /bench/`. | 3 s max on each state; the bench interaction is the only "interactive demo" — keep it snappy. |
| 21 | 2:36–2:52 | 16 s | **Slam 12** (end card: "Proof, not promises.") held, then fade to black with links. | Links on card: github.com/LangerSword/proofwright · sonarcloud.io · langersword_proofwright-target. Hold ≥4 s on the card so links are readable. | Slam pass; hold last card; fade audio out. |

Every slam card already carries its own caption; for terminal/browser shots add small lower-left
captions in the edit (Mona Sans or system sans, 24–28 px, white with 60 % shadow, yellow for KILLED).

---

## 4. Voice-over (optional — captions already carry it; record only if you want)

Read calm and flat, like a morning standup — ~155 words total:

> 0:07 Tonight, a five-agent crew wrote tests for code nobody had covered — and merged one only
> when it killed a real injected bug. 0:18 Four units at once, each with its own worktree, branch and
> pull request. 0:38 Tirion wrote one test file for `validators/port.ts`. The adversary injected
> three real mutants into the covered lines — greater-than, less-than, and a flipped boolean. The
> test failed on all three. 1:02 Two hundred sixty-four pull requests merged. One thousand seven
> hundred fifty-seven tests. Six hundred forty-six mutants killed, zero invalid runs. 1:40 A hundred
> and three units parked needs-human — every one named, none smuggled in. 1:54 Then we pulled the
> plug. SIGKILL, mid-workflow, at superstep four. The same root came back up, resumed from the
> checkpoint, and merged the PR. 2:16 The gate is enforced by branch protection: an early merge was
> refused with a four-oh-five until CI and SonarQube went green. 2:36 Proofwright. Proof, not
> promises.

---

## 5. Recording setup (local Hermes / you)

1. **Resolution** 1920×1080, 60 fps (30 is fine; 1080p required). Record in OBS/QuickTime/screen
   reorder with the browser at 100 % and no chrome (F11 on the slam page; hide bookmarks).
2. **One pass per asset**: record the slam auto-play once (fullscreen, wait 1 s, press `R`, let it run
   to the end card ~50 s); record terminal shots separately from cue files; record browser shots
   separately. Name files `01-slam.mp4`, `02-cue01.mp4`, … so editing is mechanical.
3. **Terminal look**: dark background (`#0c0c12`), light text, 20–24 pt monospace, cursor visible,
   `clear` before each take, window 1400×800 and scale to fill the 1080p frame in editing (crop,
   don't stretch). Hide the Hermes sidebar if recording from inside the app.
4. **Clean secrets**: never open `.env` / `auth.json`; `cd` straight into `fleet`; if a tooltip or
   autocomplete shows a path with secrets, re-record the take.
5. **Slam file needs its fonts** — keep `fleet/evidence/video/fonts/` next to `stat-slam.html`
   (it's already there). Open with `file://` in Chrome; no server needed.
6. **Editing** (DaVinci Resolve / CapCut / ffmpeg): hard cuts on beats, no soft wipes; accent
   colours only yellow `#ffd84d` + blue `#0000f2`; punch-ins 110–115 % on KILLED / gate OK / merge
   lines; music: minimal synth pulse 100–110 bpm, drop it to silence at the SIGKILL (shot 17) and
   bring it back on "resumed"; add quiet keyboard/typing SFX on terminal shots; no voice required
   (captions are burned in on the cards), or use the §4 VO.
7. **Export**: H.264 MP4, 1080p60 (or 30), ~10–16 Mbps, AAC 192 kbps, loudness −14 LUFS. Target
   **2:52**, never exceed **3:00** (hackathon hard limit).
8. **Upload**: YouTube (unlisted or public) title `Proofwright — Tests That Earn Their Merge | Night
   Shift 2026`, description with the links + the 6 numbers; also drop the MP4 at
   `demo/proofwright-demo.mp4` in the repo if you want it stored with the submission.

---

## 6. Verify these before export (all real, in `fleet/docs/real-data.json`)

- 367 units · 147 modules · 53.4 % line coverage before the shift
- **264** proven & merged (PR #1 … #283) · every merge after SonarQube Cloud PR gate OK
- **1,757** tests written by Tirion · target main **1,920 tests / 281 files** · `tsc` clean
- **754** mutants injected · **646** killed · 0 invalid · 359 author passes · median **44.3 s**
- **103** parked needs-human: 83 no mutable site · 17 weak test · 2 author-session failures · 1 gate timeout · **0 rejected**
- `night-shift-1`: **6 h 40 m** (22:12–07:42 IST) · 102 merged · **2 live SIGKILL resumes** (2nd at superstep 4)
- `night-shift-2`: **4 h** · `--parallel 4` (05:31–09:31 IST) · 181 re-tried → **161 merged**
- Branch protection probe PR #284: **405** before check, merged after check · fleet **116 tests**

## 7. Hard don'ts

- No tokens, `.env`, `auth.json`, `subagent-sessions.json` on screen. No fake terminal output — every
  line in the cues is from the committed logs (if you need a new line, `grep` the real log).
- Don't say the fleet wrote the target's `src/` — it writes **tests only**; edits outside
  `test/` + `.proofwright/` are reverted.
- Don't call parked units "rejected" — surviving mutant after 3 passes = **needs-human**.
- Don't quote fixture/local-mode numbers (PR #101, 109 tests, 33.6 s) — those were keyless
  rehearsals; the cloud numbers above are the real run.
- Don't exceed 3:00. If you're over, cut Shot H (site montage) and the hook, never the Tirion mutant
  kills or the crash-resume.
