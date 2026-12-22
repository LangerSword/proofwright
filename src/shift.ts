// The shift: the window loop that feeds the unit state machine, and the tool the scheduled
// Reporter calls to open that window. One shift = one nightly epoch.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tool, type ToolDefinition } from "@future-agi/omega-core";
import { note } from "./log.ts";
import { loadConfig } from "./config.ts";
import { mutate, sortMutantsForProof } from "./core/index.ts";
import { assertSafeUnitId, safeJoin } from "./safety.ts";
import type { SpikeModel } from "./model.ts";
import { TERMINAL_PHASES, type Phase, type Unit } from "./types.ts";
import { appendEvent, atomicWriteJson, loadState, readJsonLines, runsRoot, setPhase } from "./store.ts";
import { loadQueue, refreshQueue } from "./tools.ts";
import { readCheckpoint, runUnit, type RunUnitResult } from "./workflow.ts";

export const SHIFT_WINDOW_MS = 6.5 * 60 * 60 * 1000; // 00:30 → 07:00 IST

export interface ShiftUnitLine {
  unitId: string;
  phase: Phase | "failed";
  verdict: string | null;
  killRate: number | null;
  passes: number;
  note: string;
}

export interface ShiftSummary {
  epochId: string;
  status: "complete" | "window-closed" | "kill-switch";
  startedAt: string;
  endedAt: string;
  durationMs: number;
  attempted: number;
  merged: number;
  rejected: number;
  needsHuman: number;
  skipped: number;
  units: ShiftUnitLine[];
  reportPath: string;
  cached?: boolean;
}

export interface RunShiftOptions {
  epochId: string;
  model: SpikeModel;
  windowMs?: number;
  unitIds?: string[];
  maxUnits?: number;
  /** When true, keep the shift open (heartbeat log lines) until the window closes even if the queue drains. */
  hold?: boolean;
  /** Test seam: "probe:2" / "author" kills the process during a unit (passed to runUnit). */
  crashAt?: string;
  /** Units processed at once, each on its own worktree/branch/PR (default 1; capped at 8). */
  parallel?: number;
}

function shiftFile(epochId: string): string {
  assertSafeUnitId(epochId);
  return safeJoin(runsRoot(), `shifts/${epochId}.json`);
}

function unitLine(unitId: string): ShiftUnitLine {
  const rec = loadState().units[unitId];
  return {
    unitId,
    phase: rec?.phase ?? "queued",
    verdict: rec?.probe?.verdict ?? null,
    killRate: rec?.probe?.killRate ?? null,
    passes: rec?.author.passes ?? 0,
    note: rec?.probe?.reason ?? (rec?.gate?.status === "FAILED" ? rec.gate.issues.join("; ") : "") ?? ""
  };
}

/** Quick pre-screen: a unit whose lines contain no mutable site can never be proven. */
function mutableSiteCount(unit: Unit): { ok: boolean; count: number } {
  try {
    const cfg = loadConfig();
    const source = readFileSync(safeJoin(cfg.targetDir, unit.file), "utf8");
    const sites = sortMutantsForProof(
      mutate(source, unit.file, [unit.startLine, unit.endLine], { repoRoot: cfg.targetDir, projectDir: cfg.targetDir })
    ).filter((m) => m.inRange !== false && m.line >= unit.startLine && m.line <= unit.endLine);
    return { ok: true, count: sites.length };
  } catch {
    return { ok: false, count: 0 };
  }
}

/** Writes the morning report from durable state only — a restart can always regenerate it. */
export function writeMorningReport(epochId: string, summary: ShiftSummary): string {
  assertSafeUnitId(epochId);
  const state = loadState();
  const ist = (iso: string): string =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  const totalMinutes = Math.max(0, Math.floor(summary.durationMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const records = summary.units.map((unit) => ({ line: unit, rec: state.units[unit.unitId] })).filter((entry) => entry.rec !== undefined);

  let testsWritten = 0;
  let testsProven = 0;
  let testsRewritten = 0;
  let injected = 0;
  let killed = 0;
  let survived = 0;
  let invalid = 0;
  for (const { rec } of records) {
    if (rec === undefined) continue;
    const passes = rec.author.passes;
    if (passes > 0) {
      testsWritten += passes;
      testsRewritten += Math.max(0, passes - 1);
    }
    if (rec.probe?.verdict === "proven") testsProven += 1;
    const valid = rec.probe?.results.filter((r) => r.invalid !== true) ?? [];
    const bad = rec.probe?.results.filter((r) => r.invalid === true) ?? [];
    injected += valid.length;
    killed += valid.filter((r) => r.killed).length;
    survived += valid.filter((r) => !r.killed).length;
    invalid += bad.length;
  }

  const lines: string[] = [];
  lines.push(`# PROOFWRIGHT — Morning Report (${epochId})`);
  lines.push("");
  lines.push(
    `Shift ${ist(summary.startedAt)}–${ist(summary.endedAt)} IST · ${hours} h ${String(minutes).padStart(2, "0")} m unattended · ${summary.attempted} units attempted · ${summary.merged} PRs merged · ${summary.needsHuman} needs-human · ${summary.rejected} rejected · status ${summary.status}`
  );
  const triageReason = (entry: (typeof records)[number]): string => {
    const rec = entry.rec;
    const note = rec?.history.filter((h) => h.phase === "needs-human" && h.note !== undefined).at(-1)?.note;
    return note ?? rec?.probe?.reason ?? rec?.gate?.issues.join("; ") ?? entry.line.note ?? "triage";
  };
  const parkedUnresolved = records.filter((entry) => entry.line.phase === "rejected" || (entry.line.phase === "needs-human" && triageReason(entry).includes("survived after"))).length;
  lines.push(`Tests written ${testsWritten} · proven by mutant kill ${testsProven} · rewritten after bounce ${testsRewritten} · parked unresolved ${parkedUnresolved}`);
  lines.push(`Mutants injected ${injected} · killed ${killed} · survived ${survived} · invalid runs ${invalid}`);

  const merged = records.filter((entry) => entry.line.phase === "merged");
  lines.push(
    merged.length === 0
      ? "Merged: (none)"
      : `Merged: ${merged
          .slice(0, 12)
          .map((entry) => `${entry.rec?.pr === undefined ? "" : `#${entry.rec.pr.number} `}${entry.line.unitId}`)
          .join(" · ")}${merged.length > 12 ? ` · +${merged.length - 12} more` : ""}`
  );

  const needsYou = records.filter((entry) => entry.line.phase === "needs-human");
  lines.push(
    needsYou.length === 0
      ? "Needs you: (nothing)"
      : `Needs you: ${needsYou
          .slice(0, 6)
          .map((entry) => `${entry.line.unitId} — ${triageReason(entry)}`)
          .join(" · ")}${needsYou.length > 6 ? ` · +${needsYou.length - 6} more` : ""}`
  );

  const wrong = records
    .filter((entry) => entry.line.phase === "rejected" || entry.rec?.gate?.status === "FAILED" || (entry.line.phase === "needs-human" && triageReason(entry).includes("survived after")))
    .map((entry) => `${entry.line.unitId}: ${triageReason(entry)}`);
  lines.push(wrong.length === 0 ? "What went wrong: (nothing rejected or parked unresolved)" : `What went wrong: ${wrong.slice(0, 6).join(" · ")}${wrong.length > 6 ? ` · +${wrong.length - 6} more` : ""}`);

  const reports = readJsonLines<{ unitId: string; line: string }>(join(runsRoot(), "report-lines.jsonl"));
  if (reports.length > 0) {
    lines.push("");
    lines.push("## Chronicler lines");
    for (const entry of reports.slice(-30)) {
      lines.push(`- ${entry.unitId}: ${entry.line.replace(/\s+/g, " ").slice(0, 240)}`);
    }
  }
  const path = safeJoin(runsRoot(), `reports/${epochId}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
}

/**
 * Run the queue through the unit workflow until the window closes, the kill switch appears, or the
 * queue drains. Units in a terminal phase are skipped without touching their checkpoint.
 */
export async function runShift(options: RunShiftOptions): Promise<ShiftSummary> {
  const { epochId, model } = options;
  assertSafeUnitId(epochId);
  const windowMs = options.windowMs ?? SHIFT_WINDOW_MS;
  const cached = readShiftCache(epochId);
  if (cached !== undefined) {
    note(`shift ${epochId}: already complete (${cached.merged} merged, ${cached.rejected} rejected, ${cached.needsHuman} needs-human) — cached summary returned`);
    return { ...cached, cached: true };
  }

  const startedAt = new Date().toISOString();
  const deadline = Date.now() + windowMs;
  const queue = refreshQueue().filter((unit) => options.unitIds === undefined || options.unitIds.includes(unit.unitId));
  const killSwitch = join(runsRoot(), "KILL_SWITCH");
  const summary: ShiftSummary = {
    epochId,
    status: "complete",
    startedAt,
    endedAt: startedAt,
    durationMs: 0,
    attempted: 0,
    merged: 0,
    rejected: 0,
    needsHuman: 0,
    skipped: 0,
    units: [],
    reportPath: safeJoin(runsRoot(), `reports/${epochId}.md`)
  };

  appendEvent({ event: "shift.start", epochId, queue: queue.map((unit) => unit.unitId), windowMs });
  note(`shift ${epochId}: window open, ${windowMs} ms, queue [${queue.map((unit) => unit.unitId).join(", ")}]`);

  // Fan-out: `parallel` workers pull from the same queue. Every unit owns its worktree, branch, PR
  // and checkpoints, so workers share no mutable state; all state and log writes below are
  // synchronous in this single Node process, which keeps state.json consistent without a lock.
  const parallel = Math.min(8, Math.max(1, Math.floor(options.parallel ?? 1)));
  let nextIndex = 0;
  let stop = false;

  const attemptUnit = async (unit: Unit): Promise<void> => {
    const rec = loadState().units[unit.unitId];
    if (rec !== undefined && TERMINAL_PHASES.includes(rec.phase)) {
      summary.skipped += 1;
      summary.units.push({ ...unitLine(unit.unitId), note: "already done — skipped without touching its checkpoint" });
      note(`shift ${epochId}: skip ${unit.unitId} — ${rec.phase} (already done)`);
      return;
    }
    if (existsSync(killSwitch)) {
      if (!stop) note(`shift ${epochId}: kill switch present at ${killSwitch}; stopping after ${summary.attempted} unit(s)`);
      summary.status = "kill-switch";
      stop = true;
      return;
    }
    if (Date.now() > deadline) {
      summary.status = "window-closed";
      note(`shift ${epochId}: window closed before ${unit.unitId}`);
      stop = true;
      return;
    }
    if (options.maxUnits !== undefined && summary.attempted >= options.maxUnits) {
      summary.status = "window-closed";
      appendEvent({ event: "shift.budget", epochId, reason: "maxUnits reached" });
      stop = true;
      return;
    }

    // Pre-screen: units with no mutable site in their uncovered lines can never be proven — park
    // them before spending an Author pass (about 23% of the sample testbed queue).
    const prescreen = mutableSiteCount(unit);
    if (prescreen.ok && prescreen.count === 0) {
      const reason = "no mutable sites in the covered lines (unverifiable) — skipped before authoring";
      setPhase(unit.unitId, "needs-human", reason);
      appendEvent({ event: "queue.prescreen", epochId, unitId: unit.unitId, verdict: "unverifiable", reason });
      summary.units.push({ unitId: unit.unitId, phase: "needs-human", verdict: "unverifiable", killRate: 0, passes: 0, note: reason });
      note(`shift ${epochId}: skip ${unit.unitId} — ${reason}`);
      return;
    }

    summary.attempted += 1;
    const resuming = readCheckpoint(unit.unitId) !== undefined;
    note(`shift ${epochId}: unit ${unit.unitId} — ${resuming ? "resuming from checkpoint" : "fresh start"}`);
    try {
      const run: RunUnitResult = await runUnit(unit, { model, ...(options.crashAt === undefined ? {} : { crashAt: options.crashAt }) });
      const line = unitLine(unit.unitId);
      if (run.status !== "succeeded") {
        setPhase(unit.unitId, "needs-human", `workflow ended ${run.status}`);
        summary.needsHuman += 1;
        summary.units.push({ ...line, phase: "needs-human", note: `workflow ended ${run.status}` });
      } else {
        summary.units.push(line);
        if (line.phase === "merged") summary.merged += 1;
        else if (line.phase === "rejected") summary.rejected += 1;
        else if (line.phase === "needs-human") summary.needsHuman += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setPhase(unit.unitId, "needs-human", `run failed: ${message}`);
      appendEvent({ event: "shift.unit_failed", epochId, unitId: unit.unitId, error: message });
      summary.needsHuman += 1;
      summary.units.push({ ...unitLine(unit.unitId), phase: "needs-human", note: `run failed: ${message}` });
      note(`shift ${epochId}: unit ${unit.unitId} failed — ${message}`);
    }
  };

  const worker = async (): Promise<void> => {
    while (!stop) {
      const idx = nextIndex++;
      if (idx >= queue.length) return;
      await attemptUnit(queue[idx]!);
    }
  };
  const workerCount = Math.min(parallel, Math.max(1, queue.length));
  if (parallel > 1) note(`shift ${epochId}: fan-out enabled — ${workerCount} units in parallel (own worktree, branch and PR each)`);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  // Headline counts come from durable state for the whole queue, so a resumed shift reports every
  // terminal unit (including the ones skipped as already done in this process).
  {
    const state = loadState();
    let mergedCount = 0;
    let rejectedCount = 0;
    let needsHumanCount = 0;
    for (const unit of queue) {
      const rec = state.units[unit.unitId];
      if (rec === undefined) continue;
      if (rec.phase === "merged") mergedCount += 1;
      else if (rec.phase === "rejected") rejectedCount += 1;
      else if (rec.phase === "needs-human") needsHumanCount += 1;
    }
    summary.merged = mergedCount;
    summary.rejected = rejectedCount;
    summary.needsHuman = needsHumanCount;
    summary.attempted = mergedCount + rejectedCount + needsHumanCount;
  }

  // Optional hold: a real night shift stays on duty until the window closes even after the queue drains.
  if (options.hold === true && summary.attempted < (options.maxUnits ?? Number.MAX_SAFE_INTEGER)) {
    let beat = 0;
    while (Date.now() < deadline && !existsSync(killSwitch)) {
      beat += 1;
      appendEvent({ event: "shift.heartbeat", epochId, beat, queueRemaining: 0, at: new Date().toISOString() });
      if (beat === 1 || beat % 10 === 0) note(`shift ${epochId}: heartbeat ${beat} — queue drained, holding the window open`);
      await new Promise((resolve) => setTimeout(resolve, Math.min(60_000, Math.max(0, deadline - Date.now()))));
    }
  }

  summary.endedAt = new Date().toISOString();
  summary.durationMs = Date.parse(summary.endedAt) - Date.parse(summary.startedAt);
  summary.reportPath = writeMorningReport(epochId, summary);
  atomicWriteJson(shiftFile(epochId), summary);
  appendEvent({
    event: "shift.complete",
    epochId,
    status: summary.status,
    attempted: summary.attempted,
    merged: summary.merged,
    rejected: summary.rejected,
    needsHuman: summary.needsHuman,
    skipped: summary.skipped,
    durationMs: summary.durationMs
  });
  note(
    `shift ${epochId}: ${summary.status} — attempted ${summary.attempted}, merged ${summary.merged}, rejected ${summary.rejected}, needs-human ${summary.needsHuman}, skipped ${summary.skipped}`
  );
  return summary;
}

function readShiftCache(epochId: string): ShiftSummary | undefined {
  const path = shiftFile(epochId);
  if (!existsSync(path)) return undefined;
  const summary = JSON.parse(readFileSync(path, "utf8")) as ShiftSummary;
  return summary.status === "complete" ? summary : undefined;
}

/** The one tool the scheduled Reporter may call. Same epoch twice returns the cached summary. */
export function createOpenShiftWindowTool(options: { model: SpikeModel; windowMs?: number; unitIds?: string[]; hold?: boolean }): ToolDefinition {
  return tool({
    name: "open_shift_window",
    description:
      "Open the Proofwright shift window for one nightly epoch: run the queued units through the Author/Adversary/Gatekeeper state machine until the window closes. Idempotent per epoch.",
    inputSchema: { epochId: "string" },
    mutating: true,
    execute: async ({ epochId }: { epochId: string }) => {
      const summary = await runShift({
        epochId,
        model: options.model,
        hold: options.hold ?? true,
        ...(options.windowMs === undefined ? {} : { windowMs: options.windowMs }),
        ...(options.unitIds === undefined ? {} : { unitIds: options.unitIds })
      });
      return summary as unknown as Record<string, never>;
    }
  });
}
