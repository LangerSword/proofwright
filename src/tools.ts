// The workflow's tool steps. Each one is re-entrant: it reads runs/state.json first and skips
// work that is already recorded, because Omega re-runs the step that was in flight when the
// process died.
//
// Integration map:
//   Scout queue      -> @proofwright core coverage reader over the target's coverage-final.json
//   Author           -> Omega SubagentSupervisor -> Tirion headless (src/workers/tirion-entry.ts)
//   Adversary        -> ts-morph mutator + Vitest runner from src/core/*
//   Gatekeeper       -> SonarQube PR gate + GitHub merge in cloud mode; proof gate always
//   Chronicler       -> deduplicated report lines + JSONL log
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  createShellSubagentProfile,
  tool,
  type JsonValue,
  type SubagentSessionRecord,
  type ToolDefinition
} from "@future-agi/omega-core";
import { note } from "./log.ts";
import { FLEET_ROOT, loadConfig } from "./config.ts";
import { loadCoverage, mutate, sortMutantsForProof, runTestFile, type Mutant, type RunResult } from "./core/index.ts";
import { createGitHubClient, type GitHubClient } from "./gates/github.ts";
import { createSonarClient, isPendingPullRequestAnalysis, SonarHttpError, type GateStatusResult, type SonarClient } from "./gates/sonar.ts";
import { assertSafeUnitId, safeJoin } from "./safety.ts";
import { branchName, changedPaths, commitPaths, ensureGitWorktree, git, isTracked, pushBranch } from "./gates/git.ts";
import {
  appendEffect,
  appendEvent,
  loadState,
  readJsonLines,
  requireUnit,
  runsRoot,
  saveState,
  setPhase,
  updateUnit
} from "./store.ts";
import type { BaselineRun, MutantResult, MutantSite, Phase, Unit } from "./types.ts";

export const MAX_MUTANTS_PER_UNIT = 3;
const TEST_TIMEOUT_MS = 60_000;
const SHA_LENGTH = 16;
const json = (value: unknown): JsonValue => value as JsonValue;
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, SHA_LENGTH);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** An external kill, so the kill lands even if the waiting tool step blocks the event loop. */
function armExternalKill(delayMs: number): void {
  const script = `setTimeout(() => { try { process.kill(${process.pid}, "SIGKILL"); } catch {} }, ${delayMs});`;
  const child = spawn(process.execPath, ["-e", script], { stdio: "ignore", detached: true });
  child.unref();
}

const WORKTREE_SKIP = new Set(["node_modules", "coverage", "dist", ".proofwright"]);

/** Scout's artifact: the ranked coverage-gap queue over the target repo. */
function buildQueue(): Unit[] {
  const cfg = loadConfig();
  if (!existsSync(cfg.coveragePath)) {
    throw new Error(`coverage file not found: ${cfg.coveragePath} (run the target's coverage first)`);
  }
  const uncovered = loadCoverage(cfg.coveragePath, { repoRoot: cfg.targetDir });
  return uncovered.map((u) => {
    assertSafeUnitId(u.unitId);
    let srcHash: string | undefined;
    try {
      const source = readFileSync(safeJoin(cfg.targetDir, u.file), "utf8").split("\n");
      srcHash = sha256(source.slice(u.startLine - 1, u.endLine).join("\n"));
    } catch {
      // target file missing: leave srcHash undefined and let the Author step surface the error
    }
    return {
      unitId: u.unitId,
      file: u.file,
      symbol: u.file,
      startLine: u.startLine,
      endLine: u.endLine,
      uncoveredLines: u.uncoveredLines,
      ...(srcHash === undefined ? {} : { srcHash })
    };
  });
}

export function queueFilePath(): string {
  return join(runsRoot(), "queue.json");
}

/**
 * The queue is snapshotted to runs/queue.json the first time Scout builds it; the tool steps reuse
 * that snapshot so a transiently missing or rewritten coverage file can never kill a unit mid-run.
 */
export function loadQueue(): Unit[] {
  const path = queueFilePath();
  if (existsSync(path)) {
    try {
      const cached = JSON.parse(readFileSync(path, "utf8")) as Unit[];
      if (Array.isArray(cached) && cached.length > 0) return cached;
    } catch {
      // fall through and rebuild
    }
  }
  const units = buildQueue();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(units, null, 2)}\n`);
  return units;
}

/** Rebuild the queue snapshot from the current coverage file (start of a shift / re-scan). */
export function refreshQueue(): Unit[] {
  try {
    const units = buildQueue();
    const path = queueFilePath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(units, null, 2)}\n`);
    appendEvent({ event: "queue.refreshed", units: units.length });
    note(`queue: ${units.length} uncovered unit(s) from coverage`);
    return units;
  } catch (error) {
    note(`queue refresh skipped (${messageOf(error)}) — using the existing snapshot`);
    return loadQueue();
  }
}

/** Attempt-scoped test file: an orphaned CLI from an interrupted pass can only ever rewrite its own
 * pass's file, never the test a later pass recorded. This is what makes the Author step re-entrant. */
export function testFileFor(unitId: string, pass: number): string {
  assertSafeUnitId(unitId);
  return `test/proofwright/${unitId}.pass${pass}.test.ts`;
}

function copyTree(src: string, dest: string, options: { keepGit?: boolean } = {}): void {
  cpSync(src, dest, {
    recursive: true,
    filter: (source) => {
      const rel = relative(src, source);
      if (!rel) return true;
      return !rel.split(/[\\/]/).some((segment) => WORKTREE_SKIP.has(segment) || (options.keepGit !== true && segment === ".git"));
    }
  });
  const realModules = join(src, "node_modules");
  if (existsSync(realModules)) {
    try {
      symlinkSync(realModules, join(dest, "node_modules"), "dir");
    } catch {
      // If symlinking is not permitted the runner reports an error status.
    }
  }
}

/** The Author's per-unit worktree: a copy of the target (with its git history) that the CLI may edit. */
export function ensureWorktree(unit: Unit): string {
  const cfg = loadConfig();
  const dir = join(runsRoot(), "worktrees", unit.unitId);
  const marker = join(dir, ".proofwright", "worktree.json");
  if (!existsSync(marker)) {
    mkdirSync(dirname(dir), { recursive: true });
    // keepGit: the unit branch must share history with `main`, or a PR cannot be built from it.
    copyTree(cfg.targetDir, dir, { keepGit: true });
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, `${JSON.stringify({ createdAt: new Date().toISOString(), unitId: unit.unitId })}\n`);
  }
  ensureGitWorktree(dir, branchName(unit.unitId), cfg.baseBranch);
  return dir;
}

/**
 * Revert files the Author was not allowed to touch: tracked files are checked out from HEAD,
 * untracked files/directories are removed (after path confinement). The caller re-reads changedPaths
 * and fails the pass if anything remains.
 */
export function revertIllegalPaths(worktree: string, paths: string[]): void {
  for (const path of paths) {
    if (isTracked(worktree, path)) {
      git(worktree, ["checkout", "--", path]);
    } else {
      try {
        rmSync(safeJoin(worktree, path), { recursive: true, force: true });
      } catch {
        // leftover paths are reported by the caller's second changedPaths check
      }
    }
  }
}

export function isAllowedChange(path: string): boolean {
  return path.startsWith("test/") || path === ".proofwright" || path.startsWith(".proofwright/");
}

/** Worktree infrastructure the fleet itself creates (the node_modules symlink from copyTree). It is
 * not author content, so it must never fail the trust boundary even when a target's .gitignore uses a
 * trailing-slash pattern that does not match symlinks. */
const WORKTREE_INFRA = new Set(["node_modules"]);

export function illegalChanges(worktree: string): string[] {
  return changedPaths(worktree).filter((p) => !WORKTREE_INFRA.has(p) && !isAllowedChange(p));
}

function parseCliJson(record: SubagentSessionRecord): Record<string, unknown> | undefined {
  const lines = (record.result?.stdout ?? "").trim().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed: unknown = JSON.parse(lines[i]!);
      if (typeof parsed === "object" && parsed !== null) return parsed as Record<string, unknown>;
    } catch {
      // keep looking for the last JSON line
    }
  }
  return undefined;
}

function toSite(mutant: Mutant): MutantSite {
  return {
    id: mutant.siteId,
    siteId: mutant.siteId,
    operator: mutant.operator,
    file: mutant.file,
    line: mutant.line,
    col: mutant.column ?? 0,
    from: mutant.from,
    to: mutant.to,
    ...(mutant.start === undefined ? {} : { start: mutant.start }),
    ...(mutant.end === undefined ? {} : { end: mutant.end }),
    ...(mutant.inRange === undefined ? {} : { inRange: mutant.inRange })
  };
}

function applySiteToText(original: string, site: MutantSite): string | null {
  if (
    site.start !== undefined &&
    site.end !== undefined &&
    site.start >= 0 &&
    site.end <= original.length &&
    original.slice(site.start, site.end) === site.from
  ) {
    return original.slice(0, site.start) + site.to + original.slice(site.end);
  }
  const lines = original.split("\n");
  const index = site.line - 1;
  const line = lines[index];
  if (line === undefined) return null;
  const at = line.indexOf(site.from);
  if (at < 0) return null;
  lines[index] = line.slice(0, at) + site.to + line.slice(at + site.from.length);
  return lines.join("\n");
}

function planSites(unit: Unit, worktree: string): MutantSite[] {
  const source = readFileSync(safeJoin(worktree, unit.file), "utf8");
  const candidates = sortMutantsForProof(
    mutate(source, unit.file, [unit.startLine, unit.endLine], { repoRoot: worktree, projectDir: worktree })
  ).filter((m) => m.inRange !== false && m.line >= unit.startLine && m.line <= unit.endLine);
  return candidates.slice(0, MAX_MUTANTS_PER_UNIT).map(toSite);
}

export interface RoleToolOptions {
  /** "probe:2" kills the process just before the second mutant runs; "author" kills it while the CLI runs. */
  crashAt?: string;
}

export function createRoleTools(options: RoleToolOptions = {}): ToolDefinition[] {
  const { crashAt } = options;
  const cfg = loadConfig();

  // ---- AUTHOR: run Tirion headless under Omega's SubagentSupervisor ---------------------------
  const authorTests = tool({
    name: "author_tests",
    description:
      "Run the Tirion headless coding agent on one unit through Omega's SubagentSupervisor and wait for its session. " +
      "Writes tests only; branches, commits and (cloud mode) opens a PR. Skips when a succeeded session for this pass is already stored.",
    inputSchema: { unitId: "string", instruction: "string" },
    mutating: true,
    execute: async ({ unitId, instruction }: { unitId: string; instruction: string }) => {
      assertSafeUnitId(unitId);
      const unit = requireUnit(loadQueue(), unitId);
      setPhase(unitId, "authoring");
      const before = updateUnit(unitId, () => {});
      const bounced =
        before.probe !== undefined &&
        before.probe.pass === before.author.passes &&
        (before.probe.verdict === "vacuous" || before.probe.verdict === "broken");
      const pass = before.author.passes === 0 ? 1 : bounced ? before.author.passes + 1 : before.author.passes;
      const testFile = testFileFor(unitId, pass);
      const worktree = ensureWorktree(unit);
      // Bounce cleanup: drop test files from earlier passes so the final PR only carries the proven test.
      for (let earlier = 1; earlier < pass; earlier++) {
        rmSync(join(worktree, testFileFor(unitId, earlier)), { force: true });
      }
      const stored = before.author.instruction ?? "";
      const effectiveInstruction = instruction !== undefined && instruction.trim() !== "" ? instruction.trim() : stored;
      updateUnit(unitId, (r) => {
        r.author.instruction = effectiveInstruction;
      });

      // Fixture author (tests/crash rehearsals only): copy a checked-in candidate test instead of calling Tirion.
      if (cfg.authorMode === "fixture") {
        const fixture = join(FLEET_ROOT, "fixtures", "tests", `${unitId}.test.ts`);
        if (!existsSync(fixture)) throw new Error(`fixture author: no fixture test for ${unitId}`);
        if (crashAt === "author") {
          appendEvent({ event: "crash.injected", unitId, pass, at: "author" });
          note(`crash.injected: external SIGKILL in 300 ms during author pass ${pass} (while the fixture author is in flight)`);
          armExternalKill(300);
        }
        const fixtureDelayMs = Number(process.env.PROOFWRIGHT_FIXTURE_DELAY_MS ?? 0);
        if (fixtureDelayMs > 0) await sleep(fixtureDelayMs);
        mkdirSync(dirname(join(worktree, testFile)), { recursive: true });
        writeFileSync(join(worktree, testFile), readFileSync(fixture, "utf8"));
        commitPaths(worktree, [testFile, ...previousTestFiles(unitId, pass)], `test(proofwright): cover ${unitId} (pass ${pass})`);
        const pr = await ensurePullRequest(unitId, worktree, testFile);
        updateUnit(unitId, (r) => {
          r.author = { passes: pass, testFile, instruction: effectiveInstruction, ...(pr === undefined ? {} : { pr }) };
        });
        appendEvent({ event: "author.fixture", unitId, pass, testFile });
        note(`author ${unitId} pass ${pass}: fixture test written (author mode fixture)`);
        return json({ ok: true, unitId, pass, testFile, skipped: false, cli: null, pr: pr ?? null });
      }

      if (before.author.testFile === testFile && before.author.passes === pass && existsSync(join(worktree, testFile))) {
        appendEvent({ event: "author.ready", unitId, pass, testFile, reason: "test file already authored for this pass" });
        note(`author ${unitId} pass ${pass}: test file already present — skipping Tirion`);
        return json({ ok: true, unitId, pass, testFile, skipped: true, cli: before.author.cli ?? null, pr: before.pr ?? null });
      }

      const storePath = join(runsRoot(), "subagent-sessions.json");
      // One supervisor id per unit+pass: a single process may not run two active supervisors under
      // the same id, and shift --parallel has several author sessions in flight at once.
      const supervisorId = `proofwright-author-${unitId}-p${pass}`;
      const supervisor = new SubagentSupervisor({
        store: new FileSubagentSessionStore(storePath),
        supervisorId
      });
      try {
        // A previous process may have died holding a "running" session; mark those failed first.
        await supervisor.sweepStaleSessions("proofwright: author supervisor restarted before the session completed");
        const sessions = await supervisor.list();
        const done = sessions
          .filter((s) => s.metadata?.unitId === unitId && s.metadata?.pass === pass && s.status === "succeeded")
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .at(-1);
        if (done !== undefined) {
          const cli = parseCliJson(done);
          const pr = await ensurePullRequest(unitId, worktree, testFile);
          updateUnit(unitId, (r) => {
            r.author = { passes: pass, testFile, sessionId: done.id, instruction: effectiveInstruction, ...(cli === undefined ? {} : { cli }), ...(pr === undefined ? {} : { pr }) };
          });
          appendEvent({ event: "author.skipped", unitId, pass, sessionId: done.id, reason: "succeeded session already in the store" });
          note(`author ${unitId} pass ${pass}: skipped — succeeded session ${done.id} already in the store`);
          return json({ ok: true, unitId, pass, testFile, sessionId: done.id, skipped: true, cli: cli ?? null });
        }

        const profileEnv: Record<string, string> = {
          PROOFWRIGHT_AUTHOR_TIMEOUT_MS: String(cfg.authorTimeoutMs),
          ...(process.env.TIRION_BIN === undefined ? {} : { TIRION_BIN: process.env.TIRION_BIN }),
          ...(process.env.PROOFWRIGHT_LLM_BASE_URL === undefined ? {} : { PROOFWRIGHT_LLM_BASE_URL: process.env.PROOFWRIGHT_LLM_BASE_URL }),
          ...(process.env.PROOFWRIGHT_LLM_MODEL === undefined ? {} : { PROOFWRIGHT_LLM_MODEL: process.env.PROOFWRIGHT_LLM_MODEL }),
          ...(process.env.PROOFWRIGHT_LLM_KEY_FILE === undefined ? {} : { PROOFWRIGHT_LLM_KEY_FILE: process.env.PROOFWRIGHT_LLM_KEY_FILE }),
          ...(process.env.PROOFWRIGHT_AUTH_JSON === undefined ? {} : { PROOFWRIGHT_AUTH_JSON: process.env.PROOFWRIGHT_AUTH_JSON })
        };
        const profile = createShellSubagentProfile({
          id: "tirion-author",
          name: "Tirion headless coding agent",
          description: "Sonar's Tirion CLI writing one test file for Proofwright",
          command: process.execPath,
          args: [join(FLEET_ROOT, "src", "workers", "tirion-entry.ts"), worktree],
          env: profileEnv,
          timeoutMs: cfg.authorTimeoutMs + 30_000
        });
        const sandbox = new LocalSandbox({ mode: "local", root: worktree, inheritEnv: false });

        if (crashAt === "author") {
          appendEvent({ event: "crash.injected", unitId, pass, at: "author" });
          note(`crash.injected: external SIGKILL in 300 ms during author pass ${pass} (while the CLI session is in flight)`);
          armExternalKill(300);
        }

        const task = {
          unitId,
          pass,
          testFile,
          instruction: effectiveInstruction,
          worktree,
          unit: { unitId, file: unit.file, startLine: unit.startLine, endLine: unit.endLine, uncoveredLines: unit.uncoveredLines }
        };
        const session = await supervisor.start({
          task: JSON.stringify(task),
          profile,
          sandbox,
          metadata: { unitId, pass, role: "author" },
          parent: { agentId: "author", workflowNodeId: "author_tests" }
        });
        note(`author ${unitId} pass ${pass}: Tirion session ${session.id} started under supervisor ${supervisorId}`);
        const finished = await supervisor.wait(session.id);
        const cli = parseCliJson(finished);
        if (finished.status !== "succeeded" || cli?.ok !== true) {
          throw new Error(`tirion session ${finished.id} ended ${finished.status}: ${String(cli?.error ?? finished.error ?? finished.result?.stderr ?? "no detail").slice(0, 400)}`);
        }
        // Trust boundary: only test files may change. Anything else is reverted (tracked files checked
        // out, untracked files removed) and fails the pass; a second pass confirms nothing survived.
        const illegal = illegalChanges(worktree);
        if (illegal.length > 0) {
          revertIllegalPaths(worktree, illegal);
          const remaining = illegalChanges(worktree);
          if (remaining.length > 0) throw new Error(`tirion touched files outside tests/ and they could not be reverted: ${remaining.join(", ")}`);
          throw new Error(`tirion touched files outside tests/: ${illegal.join(", ")} (reverted)`);
        }
        if (!existsSync(join(worktree, testFile))) {
          throw new Error(`tirion finished without writing ${testFile}`);
        }
        commitPaths(worktree, [testFile, ...previousTestFiles(unitId, pass)], `test(proofwright): cover ${unitId} (pass ${pass})`);
        const pr = await ensurePullRequest(unitId, worktree, testFile);
        updateUnit(unitId, (r) => {
          r.author = { passes: pass, testFile, sessionId: finished.id, instruction: effectiveInstruction, ...(cli === undefined ? {} : { cli }), ...(pr === undefined ? {} : { pr }) };
        });
        appendEvent({ event: "author.done", unitId, pass, sessionId: finished.id, exitCode: finished.result?.exitCode ?? -1, durationMs: finished.result?.durationMs ?? 0 });
        note(`author ${unitId} pass ${pass}: Tirion exited ${finished.result?.exitCode ?? -1}, wrote ${testFile}`);
        return json({ ok: true, unitId, pass, testFile, sessionId: finished.id, skipped: false, cli: cli ?? null, pr: pr ?? null });
      } finally {
        supervisor.dispose();
      }
    }
  });

  function previousTestFiles(unitId: string, pass: number): string[] {
    const paths: string[] = [];
    for (let earlier = 1; earlier < pass; earlier++) paths.push(testFileFor(unitId, earlier));
    return paths;
  }

  /** Cloud mode: push the unit branch and open a PR once (idempotent). Local mode: no-op. */
  async function ensurePullRequest(unitId: string, worktree: string, testFile: string): Promise<{ number: number; branch: string; merged: boolean } | undefined> {
    if (cfg.gateMode !== "cloud") return undefined;
    if (cfg.githubToken === undefined || cfg.githubRepo === undefined) return undefined;
    const branch = branchName(unitId);
    const pushed = pushBranch(worktree, branch, cfg.githubRepo, cfg.githubToken);
    if (!pushed.ok) throw new Error(`git push failed: ${pushed.stderr.slice(0, 300)}`);
    const existing = loadState().units[unitId]?.pr;
    if (existing !== undefined) return existing;
    const gh = createGitHubClient({ token: cfg.githubToken, repo: cfg.githubRepo });
    const created = await gh.createPR({
      head: branch,
      base: cfg.baseBranch,
      title: `test(proofwright): prove ${unitId}`,
      body: `Proofwright unit \`${unitId}\`.\n\n- tests file: \`${testFile}\`\n- every merge is gated by proof evidence and the SonarQube quality gate.\n\n_Generated and verified overnight by the Proofwright fleet._`
    });
    const pr = { number: created.pr.number, branch, merged: false };
    updateUnit(unitId, (r) => {
      r.pr = pr;
    });
    appendEvent({ event: "pr.opened", unitId, pr: pr.number, branch, created: created.created });
    note(`pr ${unitId}: #${pr.number} (${created.created ? "opened" : "already existed"}) on ${branch}`);
    return pr;
  }

  // ---- ADVERSARY: plan mutable sites on the unit's uncovered lines -----------------------------
  const planMutants = tool({
    name: "plan_mutants",
    description: "Plan up to three mutation sites inside the unit's uncovered lines with the ts-morph mutator. Read-only.",
    inputSchema: { unitId: "string" },
    execute: async ({ unitId }: { unitId: string }) => {
      assertSafeUnitId(unitId);
      const unit = requireUnit(loadQueue(), unitId);
      const worktree = ensureWorktree(unit);
      const sites = planSites(unit, worktree);
      return json({ unitId, count: sites.length, sites });
    }
  });

  // ---- ADVERSARY: run the mutants, one at a time, checkpointing after each ---------------------
  const runMutants = tool({
    name: "run_mutants",
    description:
      "Inject each planned mutant into a copy of the worktree, run only the new test file with Vitest, and record killed/survived. " +
      "Re-entrant per mutant: recorded results are never re-run.",
    inputSchema: { unitId: "string", plan: "string" },
    mutating: true,
    execute: async ({ unitId, plan }: { unitId: string; plan?: string }) => {
      assertSafeUnitId(unitId);
      const unit = requireUnit(loadQueue(), unitId);
      const current = updateUnit(unitId, () => {});
      if (current.author.testFile === undefined || current.author.passes === 0) {
        throw new Error(`run_mutants: unit ${unitId} has no authored test yet.`);
      }
      const pass = current.author.passes;
      const testFile = current.author.testFile;
      const worktree = ensureWorktree(unit);
      setPhase(unitId, "mutating");

      const firstEntry = current.probe === undefined || current.probe.pass !== pass;
      const planNote = typeof plan === "string" && plan.trim() !== "" ? plan.trim().slice(0, 600) : undefined;
      updateUnit(unitId, (r) => {
        if (r.probe === undefined || r.probe.pass !== pass) {
          r.probe = { pass, sites: [], results: [], startedAt: new Date().toISOString(), ...(planNote === undefined ? {} : { planNote }) };
        } else if (planNote !== undefined && r.probe.planNote === undefined) {
          r.probe.planNote = planNote;
        }
      });
      const sites = planSites(unit, worktree);
      updateUnit(unitId, (r) => {
        r.probe!.sites = sites;
      });

      let rec = updateUnit(unitId, () => {});
      if (rec.probe!.baseline === undefined) {
        const base: RunResult = await runTestFile({ targetDir: worktree, testFile, timeoutMs: TEST_TIMEOUT_MS });
        const baseline: BaselineRun = {
          exitCode: base.exitCode ?? 1,
          durationMs: base.durationMs,
          output: base.errorMessage ?? (base.status === "survived" ? "unmutated test run passed" : `unmutated test run ${base.status}`),
          passed: base.status === "survived",
          status: base.status
        };
        updateUnit(unitId, (r) => {
          r.probe!.baseline = baseline;
        });
        appendEvent({
          event: "baseline",
          unitId,
          pass,
          status: base.status,
          exitCode: base.exitCode ?? -1,
          durationMs: base.durationMs,
          error: base.status === "error" || base.status === "timeout" ? (base.errorMessage ?? "").slice(0, 500) : null
        });
        note(`probe ${unitId} pass ${pass}: baseline test ${base.status} (exit ${base.exitCode ?? -1})`);
      }
      rec = updateUnit(unitId, () => {});
      if (rec.probe!.baseline!.passed !== true) {
        updateUnit(unitId, (r) => {
          r.probe!.verdict = "broken";
          r.probe!.reason = `authored test is not green on unmutated source (${rec.probe!.baseline!.status ?? "failed"})`;
          r.probe!.killRate = 0;
          r.probe!.finishedAt = new Date().toISOString();
        });
        appendEvent({ event: "probe.done", unitId, pass, verdict: "broken", baselineStatus: rec.probe!.baseline!.status ?? null });
        note(`probe ${unitId} pass ${pass}: verdict broken — baseline not green`);
        return json({ unitId, pass, verdict: "broken", total: sites.length, valid: 0, killed: 0, survived: 0, invalid: 0, killRate: 0, baselineExit: rec.probe!.baseline!.exitCode, mutants: [], sites });
      }

      if (!firstEntry && rec.probe!.results.length > 0) {
        appendEvent({ event: "probe.resume", unitId, pass, skippedMutants: rec.probe!.results.length, total: sites.length });
        note(`probe ${unitId} pass ${pass}: resuming — skipping ${rec.probe!.results.length}/${sites.length} mutant(s) already recorded`);
      }

      for (let index = 0; index < sites.length; index++) {
        const site = sites[index]!;
        rec = updateUnit(unitId, () => {});
        if (rec.probe!.results.some((result) => result.id === site.id)) continue;
        if (crashAt === `probe:${index + 1}`) {
          appendEvent({ event: "crash.injected", unitId, pass, at: `probe:${index + 1}`, completedMutants: rec.probe!.results.length, of: sites.length });
          note(`crash.injected: SIGKILL before mutant ${index + 1}/${sites.length} (${site.id}); ${rec.probe!.results.length} mutant(s) already recorded`);
          process.kill(process.pid, "SIGKILL");
        }
        const copy = join(runsRoot(), "mutants", unitId, `pass${pass}`, site.id);
        rmSync(copy, { recursive: true, force: true });
        copyTree(worktree, copy);
        const targetPath = safeJoin(copy, unit.file);
        const original = readFileSync(targetPath, "utf8");
        const mutated = applySiteToText(original, site);
        if (mutated === null) {
          const result: MutantResult = {
            id: site.id, pass, line: site.line, from: site.from, to: site.to, killed: false, exitCode: -1,
            digest: "unapplied", testFile, status: "error", invalid: true, ...(site.operator === undefined ? {} : { operator: site.operator })
          };
          updateUnit(unitId, (r) => {
            r.probe!.results.push(result);
          });
          appendEvent({ event: "mutant", unitId, pass, id: site.id, invalid: true, reason: "could not apply mutant" });
          note(`probe ${unitId} pass ${pass}: mutant ${index + 1}/${sites.length} ${site.id} could not be applied — skipped`);
          continue;
        }
        writeFileSync(targetPath, mutated);
        const run = await runTestFile({ targetDir: copy, testFile, timeoutMs: TEST_TIMEOUT_MS });
        const valid = run.status === "killed" || run.status === "survived";
        const result: MutantResult = {
          id: site.id,
          pass,
          line: site.line,
          from: site.from,
          to: site.to,
          killed: run.status === "killed",
          exitCode: run.exitCode ?? -1,
          digest: sha256(mutated),
          testFile,
          status: run.status,
          invalid: !valid,
          ...(site.operator === undefined ? {} : { operator: site.operator })
        };
        updateUnit(unitId, (r) => {
          r.probe!.results.push(result);
        });
        appendEffect({ kind: "mutant.run", unitId, pass, id: site.id, line: site.line, from: site.from, to: site.to, killed: result.killed, exitCode: result.exitCode, status: run.status });
        appendEvent({ event: "mutant", unitId, pass, id: site.id, line: site.line, from: site.from, to: site.to, killed: result.killed, invalid: !valid, status: run.status, digest: result.digest, operator: site.operator ?? null });
        note(`probe ${unitId} pass ${pass}: mutant ${index + 1}/${sites.length} ${site.id} ${site.from}→${site.to} line ${site.line} → ${valid ? (result.killed ? "KILLED" : "SURVIVED") : `INVALID (${run.status})`} (test exit ${result.exitCode})`);
      }

      rec = updateUnit(unitId, () => {});
      const allResults = rec.probe!.results;
      const validResults = allResults.filter((result) => result.invalid !== true);
      const total = sites.length;
      const valid = validResults.length;
      const killed = validResults.filter((result) => result.killed).length;
      const invalid = allResults.length - valid;
      const verdict = total === 0 || valid === 0 ? "unverifiable" : killed === valid ? "proven" : "vacuous";
      const killRate = valid === 0 ? 0 : Math.round((killed / valid) * 100) / 100;
      updateUnit(unitId, (r) => {
        r.probe!.verdict = verdict;
        r.probe!.killRate = killRate;
        r.probe!.finishedAt = new Date().toISOString();
        if (verdict === "unverifiable") r.probe!.reason = total === 0 ? "no mutable sites in the uncovered lines" : "no valid mutant could be evaluated";
        if (verdict === "vacuous") r.probe!.reason = `${valid - killed}/${valid} valid mutants survived`;
      });
      appendEvent({ event: "probe.done", unitId, pass, verdict, valid, killed, survived: valid - killed, invalid, total, killRate });
      note(`probe ${unitId} pass ${pass}: verdict ${verdict} (${killed}/${valid} valid killed, ${invalid} invalid, ${total} sites)`);
      return json({
        unitId,
        pass,
        verdict,
        total,
        valid,
        killed,
        survived: valid - killed,
        invalid,
        killRate,
        baselineExit: rec.probe!.baseline!.exitCode,
        reason: rec.probe?.reason,
        sites,
        mutants: allResults
      });
    }
  });

  // ---- GATEKEEPER: proof gate + (cloud) SonarQube PR gate -------------------------------------
  const gateCheck = tool({
    name: "gate_check",
    description:
      "Verify the proof (baseline green, verdict proven, at least one valid mutant, all valid mutants killed) and, in cloud mode, poll the SonarQube PR gate until it reports OK or fails. Returns gateStatus OK or FAILED with issues.",
    inputSchema: { unitId: "string", verdictNote: "string" },
    execute: async ({ unitId, verdictNote }: { unitId: string; verdictNote?: string }) => {
      assertSafeUnitId(unitId);
      const rec = updateUnit(unitId, () => {});
      setPhase(unitId, "gating");
      const issues: string[] = [];
      const probe = rec.probe;
      if (probe === undefined) issues.push("S5999: no probe evidence recorded");
      if (probe?.baseline?.passed !== true) issues.push("S5999: baseline test is not green");
      if (probe?.verdict !== "proven") issues.push(`S5999: verdict is ${probe?.verdict ?? "missing"}, not proven`);
      const validResults = probe?.results.filter((r) => r.invalid !== true) ?? [];
      if (probe !== undefined && validResults.length === 0) issues.push("S5999: no valid mutant was injected");
      if (probe !== undefined && validResults.some((result) => !result.killed)) issues.push("S5999: a valid mutant survived");

      let sonarStatus: string | undefined;
      let projectKey = "proofwright-target";
      let issuesFromSonar: string[] = [];
      if (cfg.gateMode === "cloud") {
        projectKey = cfg.sonarProjectKey ?? "(unset SONAR_PROJECT_KEY)";
        if (cfg.sonarToken === undefined || cfg.sonarProjectKey === undefined) {
          issues.push("S0000: cloud gate requested but SONAR_TOKEN / SONAR_PROJECT_KEY is not configured");
        } else if (rec.pr === undefined) {
          issues.push("S0000: cloud gate needs a pull request for this unit (none recorded)");
        } else {
          const sonar: SonarClient = createSonarClient({ token: cfg.sonarToken, hostUrl: cfg.sonarHostUrl });
          const prNumber = rec.pr.number;
          let status: GateStatusResult | undefined;
          let pollError: string | undefined;
          const deadline = Date.now() + cfg.gatePollTimeoutMs;
          while (Date.now() < deadline) {
            try {
              status = await sonar.getPRGateStatus({ projectKey: cfg.sonarProjectKey, pullRequest: prNumber });
              if (status.status !== "NONE") break;
            } catch (error) {
              pollError = messageOf(error);
              // Bad credentials or a missing project will not heal by waiting: surface immediately.
              // A 404 saying the PR's component is not found yet is transient (CI has not submitted
              // the PR analysis): keep polling until the deadline.
              if (error instanceof SonarHttpError && [401, 403, 404].includes(error.status) && !isPendingPullRequestAnalysis(error)) break;
            }
            await sleep(cfg.gatePollIntervalMs);
          }
          sonarStatus = status?.status ?? "NONE";
          if (status === undefined || status.status === "NONE") {
            issues.push(`S0000: SonarQube PR gate did not report within ${cfg.gatePollTimeoutMs} ms${pollError === undefined ? "" : ` (${pollError})`}`);
          } else if (status.status !== "OK") {
            try {
              const list = await sonar.getAllPRIssues({ projectKey: cfg.sonarProjectKey, pullRequest: prNumber, pageSize: 100, maxPages: 3 });
              issuesFromSonar = list.issues.slice(0, 20).map((issue) => `${issue.rule}: ${issue.message}${issue.component ? ` [${issue.component}${issue.line === undefined ? "" : `:${issue.line}`}]` : ""}`);
            } catch (error) {
              pollError = messageOf(error);
            }
            const reason = status.conditions
              .filter((condition) => condition.status !== "OK")
              .map((condition) => `${condition.metricKey}: ${condition.actualValue ?? "?"} (threshold ${condition.errorThreshold ?? "?"})`)
              .join("; ");
            issues.push(`S0000: SonarQube PR gate ${status.status}${reason === "" ? "" : ` — ${reason}`}${issuesFromSonar.length === 0 ? "" : ` — ${issuesFromSonar.join("; ")}`}${pollError === undefined ? "" : ` — ${pollError}`}`);
          }
        }
      } else if (process.env.PROOFWRIGHT_SIMULATE_GATE_FAIL?.split(",").includes(unitId) === true) {
        issues.push("S9999: simulated SonarQube PR gate failure (local mode)");
      }

      const status: "OK" | "FAILED" = issues.length === 0 ? "OK" : "FAILED";
      const gateNote = typeof verdictNote === "string" && verdictNote.trim() !== "" ? verdictNote.trim().slice(0, 600) : undefined;
      updateUnit(unitId, (r) => {
        r.gate = {
          status,
          issues,
          checkedAt: new Date().toISOString(),
          projectKey,
          mode: cfg.gateMode,
          ...(sonarStatus === undefined ? {} : { sonarStatus }),
          ...(gateNote === undefined ? {} : { note: gateNote })
        };
      });
      appendEvent({ event: "gate", unitId, status, mode: cfg.gateMode, sonarStatus: sonarStatus ?? null, issues });
      note(`gate ${unitId}: ${status}${issues.length === 0 ? (cfg.gateMode === "cloud" ? " (proof complete; SonarQube PR gate OK)" : " (proof complete; SonarQube PR gate simulated OK in local mode)") : ` — ${issues.join("; ")}`}`);
      return json({ unitId, gateStatus: status, issues, projectKey, sonarStatus: sonarStatus ?? null, pullRequest: rec.pr?.number ?? null, mode: cfg.gateMode });
    }
  });

  // ---- GATEKEEPER: the only irreversible step, made idempotent --------------------------------
  const mergePr = tool({
    name: "merge_pr",
    description: "Merge the unit's PR (GitHub in cloud mode; a local PR artifact in local mode). Idempotent: a merged PR is never merged twice.",
    inputSchema: { unitId: "string" },
    mutating: true,
    execute: async ({ unitId }: { unitId: string }) => {
      assertSafeUnitId(unitId);
      const rec = updateUnit(unitId, () => {});
      // Defence in depth: the workflow edge routes only proven, gate-OK units here, but a direct tool
      // call must never merge without the proof and the gate on record.
      const validResults = rec.probe?.results.filter((r) => r.invalid !== true) ?? [];
      const proofOk = rec.probe?.baseline?.passed === true && rec.probe?.verdict === "proven" && validResults.length > 0 && validResults.every((r) => r.killed);
      if (!proofOk) throw new Error(`merge refused: unit ${unitId} has no complete proof (verdict ${rec.probe?.verdict ?? "missing"})`);
      if (rec.gate?.status !== "OK") throw new Error(`merge refused: unit ${unitId} gate status is ${rec.gate?.status ?? "missing"}`);
      if (rec.pr?.merged === true) {
        appendEvent({ event: "merge.skipped", unitId, pr: rec.pr.number });
        note(`merge ${unitId}: PR #${rec.pr.number} already merged — skipped`);
        return json({ unitId, phase: "merged", skipped: true, pr: rec.pr });
      }
      if (cfg.gateMode === "cloud") {
        if (cfg.githubToken === undefined || cfg.githubRepo === undefined) throw new Error("cloud merge needs GITHUB_TOKEN and GITHUB_REPO");
        if (rec.pr === undefined) throw new Error(`merge: unit ${unitId} has no PR`);
        const gh: GitHubClient = createGitHubClient({ token: cfg.githubToken, repo: cfg.githubRepo });
        const result = await gh.mergePR({
          pullNumber: rec.pr.number,
          commitTitle: `test(proofwright): prove ${unitId}`,
          commitMessage: `Proof: ${rec.probe?.verdict ?? "unknown"} · ${rec.probe?.results.filter((r) => r.killed).length ?? 0}/${rec.probe?.results.filter((r) => r.invalid !== true).length ?? 0} mutants killed · SonarQube gate ${rec.gate?.status ?? "?"}`
        });
        const after = await gh.getPR({ pullNumber: rec.pr.number });
        if (!after.merged) throw new Error(`merge: PR #${rec.pr.number} is not merged after merge call`);
        const pr = { ...rec.pr, merged: true, mergedAt: new Date().toISOString() };
        updateUnit(unitId, (r) => {
          r.pr = pr;
        });
        setPhase(unitId, "merged", `PR #${pr.number} merged${result.alreadyMerged ? " (already merged)" : ""}`);
        appendEvent({ event: "merge", unitId, pr: pr.number, branch: pr.branch, mode: "cloud", alreadyMerged: result.alreadyMerged });
        note(`merge ${unitId}: PR #${pr.number} merged on GitHub (branch ${pr.branch})`);
        return json({ unitId, phase: "merged", skipped: false, pr });
      }
      const state = loadState();
      const number = rec.pr?.number ?? state.prCounter + 1;
      if (rec.pr === undefined) {
        state.prCounter = number;
        saveState(state);
      }
      const pr = { number, branch: branchName(unitId), merged: true, mergedAt: new Date().toISOString() };
      updateUnit(unitId, (r) => {
        r.pr = pr;
      });
      const artifact = safeJoin(runsRoot(), `${unitId}/pr.json`);
      mkdirSync(dirname(artifact), { recursive: true });
      writeFileSync(artifact, `${JSON.stringify({ unitId, ...pr, gate: rec.gate?.status ?? null, verdict: rec.probe?.verdict ?? null, mode: "local" }, null, 2)}\n`);
      setPhase(unitId, "merged", `PR #${number} merged (local artifact)`);
      appendEvent({ event: "merge", unitId, pr: number, branch: pr.branch, mode: "local" });
      note(`merge ${unitId}: PR #${number} merged locally (branch ${pr.branch})`);
      return json({ unitId, phase: "merged", skipped: false, pr });
    }
  });

  // ---- GATEKEEPER: close a unit that cannot be proven ------------------------------------------
  const rejectUnit = tool({
    name: "reject_unit",
    description:
      "Close a unit that did not earn a merge: broken test → rejected; unverifiable or gate failure → needs-human; mutants still surviving after the last pass → needs-human (weak test or equivalent mutant).",
    inputSchema: { unitId: "string" },
    mutating: true,
    execute: async ({ unitId }: { unitId: string }) => {
      assertSafeUnitId(unitId);
      const rec = updateUnit(unitId, () => {});
      const probe = rec.probe;
      let phase: Phase;
      let reason: string;
      if (rec.gate?.status === "FAILED") {
        phase = "needs-human";
        reason = `SonarQube gate failed: ${rec.gate.issues.join("; ")}`;
      } else if (probe?.verdict === "unverifiable") {
        phase = "needs-human";
        reason = `${probe.reason ?? "no mutable sites in the covered lines"} (unverifiable) — skipped, never merged as proven`;
      } else if (probe?.verdict === "broken") {
        phase = "rejected";
        reason = probe.reason ?? "authored test fails on unmutated source";
      } else {
        phase = "needs-human";
        const validResults = probe?.results.filter((result) => result.invalid !== true) ?? [];
        const survived = validResults.filter((result) => !result.killed).length;
        reason = `${survived}/${validResults.length} valid mutant(s) survived after ${rec.author.passes} pass(es) — weak test or equivalent mutant; parked for human triage`;
      }
      setPhase(unitId, phase, reason);
      appendEffect({ kind: "unit.closed", unitId, phase, reason });
      note(`close ${unitId}: ${phase} — ${reason}`);
      return json({ unitId, phase, reason, verdict: probe?.verdict ?? null });
    }
  });

  // ---- REPORTER: append one morning-report line, deduplicated by unit + phase -------------------
  const chronicle = tool({
    name: "chronicle",
    description: "Append one morning-report line for the unit, deduplicated by unitId + phase so a re-run never doubles it.",
    inputSchema: { unitId: "string", note: "string" },
    mutating: true,
    execute: async ({ unitId, note: line }: { unitId: string; note: string }) => {
      assertSafeUnitId(unitId);
      const rec = updateUnit(unitId, () => {});
      const key = `${unitId}:${rec.phase}`;
      const existing = readJsonLines<{ key: string }>(join(runsRoot(), "report-lines.jsonl"));
      const already = existing.some((entry) => entry.key === key);
      if (!already) {
        appendEvent({ event: "report.line", key, unitId, phase: rec.phase, line });
        const path = join(runsRoot(), "report-lines.jsonl");
        mkdirSync(dirname(path), { recursive: true });
        appendFileSync(path, `${JSON.stringify({ key, unitId, phase: rec.phase, line, at: new Date().toISOString() })}\n`);
      }
      appendEffect({ kind: "chronicle", unitId, phase: rec.phase, skipped: already });
      note(`chronicle ${unitId}: ${already ? "already recorded — skipped" : "report line appended"}`);
      return json({ unitId, phase: rec.phase, line, skipped: already, key });
    }
  });

  return [authorTests, planMutants, runMutants, gateCheck, mergePr, rejectUnit, chronicle];
}

export const ROLE_TOOL_NAMES = ["author_tests", "plan_mutants", "run_mutants", "gate_check", "merge_pr", "reject_unit", "chronicle"] as const;

/** Small helper used by the schedule demo to prove the state file round-trips. */
export function stateSummary(): { units: number; merged: number; rejected: number; needsHuman: number } {
  const state = loadState();
  const records = Object.values(state.units);
  return {
    units: records.length,
    merged: records.filter((r) => r.phase === "merged").length,
    rejected: records.filter((r) => r.phase === "rejected").length,
    needsHuman: records.filter((r) => r.phase === "needs-human").length
  };
}
