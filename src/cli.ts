#!/usr/bin/env node
// Proofwright × Omega spike CLI.
//
//   node src/cli.ts run      [u-01 u-02 ...] [--mode auto|live|scripted] [--crash-at probe:2|author] [--root DIR]
//   node src/cli.ts resume   [u-01 u-02 ...] [--mode ...] [--root DIR]     (same path as run; named for the demo)
//   node src/cli.ts schedule [--now ISO] [--mode ...] [--root DIR]         (nightly window: plan, drain, advance)
//   node src/cli.ts inspect  [--root DIR]
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { FLEET_ROOT } from "./config.ts";
import { note } from "./log.ts";
import { createModel, resolveMode } from "./model.ts";
import { assertSafeUnitId } from "./safety.ts";
import { tick } from "./schedule.ts";
import { checkpointPath, effectsPath, loadState, readJsonLines, runsRoot } from "./store.ts";
import { TERMINAL_PHASES, type Phase } from "./types.ts";
import { loadQueue } from "./tools.ts";
import { checkpointSummary, readCheckpoint, runUnit } from "./workflow.ts";

// Load .env (if present) before any config is read; variables already set in the environment win.
const envFile = join(FLEET_ROOT, ".env");
if (existsSync(envFile) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // malformed .env: fall through to the process environment
  }
}

const argv = process.argv.slice(2);
const command = argv[0] ?? "help";
const flags: Record<string, string> = {};
const positional: string[] = [];
for (let i = 1; i < argv.length; i++) {
  const arg = argv[i]!;
  if (!arg.startsWith("--")) {
    positional.push(arg);
    continue;
  }
  const [key, ...rest] = arg.slice(2).split("=");
  if (rest.length > 0) flags[key!] = rest.join("=");
  else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) flags[key!] = argv[++i]!;
  else flags[key!] = "true";
}
if (flags.root !== undefined) process.env.PROOFWRIGHT_RUNS = resolve(flags.root);

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function positiveNumber(flag: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${flag} must be a positive number, got ${JSON.stringify(raw)}`);
  return value;
}

function nonNegativeInt(flag: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    throw new Error(`--${flag} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

function stateLine(unitId: string): string {
  const rec = loadState().units[unitId];
  if (rec === undefined) return `${unitId}: (no state)`;
  const probe = rec.probe;
  const verdict = probe?.verdict === undefined ? "" : ` verdict=${probe.verdict} killRate=${probe.killRate ?? 0} mutants=${probe.results.filter((r) => r.killed).length}/${probe.sites.length}`;
  const gate = rec.gate === undefined ? "" : ` gate=${rec.gate.status}`;
  const pr = rec.pr === undefined ? "" : ` pr=#${rec.pr.number}${rec.pr.merged ? " merged" : ""}`;
  const passes = rec.author.passes > 0 ? ` authorPasses=${rec.author.passes}` : "";
  return `${unitId}: phase=${rec.phase}${passes}${verdict}${gate}${pr}`;
}

async function commandRun(verb: "run" | "resume"): Promise<void> {
  const modeInfo = resolveMode(flags.mode);
  const model = createModel(modeInfo.mode);
  note(`model: ${modeInfo.mode} — ${model.label}`);
  note(`state root: ${runsRoot()}`);
  const queue = loadQueue();
  const ids = positional.length > 0 ? positional : queue.map((unit) => unit.unitId);
  let failures = 0;

  for (const unit of queue.filter((candidate) => ids.includes(candidate.unitId))) {
    const rec = loadState().units[unit.unitId];
    if (rec !== undefined && TERMINAL_PHASES.includes(rec.phase)) {
      note(`${verb} ${unit.unitId}: ${rec.phase} — completed, skipped (checkpoint not read, no step re-run)`);
      continue;
    }
    const resuming = readCheckpoint(unit.unitId) !== undefined;
    note(`${verb} ${unit.unitId}: ${resuming ? "checkpoint found — resuming from it" : "no checkpoint — fresh run"}`);
    try {
      const result = await runUnit(unit, { model, ...(flags["crash-at"] === undefined ? {} : { crashAt: flags["crash-at"] }) });
      if (result.resumed) {
        note(`${verb} ${unit.unitId}: carried over [${result.carriedOver.join(", ")}]; ran after resume [${result.ranAfterResume.join(", ")}]`);
      }
      if (result.status !== "succeeded") {
        failures += 1;
        note(`${verb} ${unit.unitId}: workflow ended ${result.status}`);
      } else {
        note(`${verb} ${unit.unitId}: workflow ${result.status} → ${stateLine(unit.unitId)}`);
      }
    } catch (error) {
      failures += 1;
      note(`${verb} ${unit.unitId}: FAILED — ${message(error)}`);
    }
  }

  for (const unitId of ids) note(`state ${stateLine(unitId)}`);
  process.exitCode = failures > 0 ? 1 : 0;
}

async function commandShift(): Promise<void> {
  const { runShift } = await import("./shift.ts");
  const modeInfo = resolveMode(flags.mode);
  const model = createModel(modeInfo.mode);
  note(`model: ${modeInfo.mode} — ${model.label}`);
  note(`state root: ${runsRoot()}`);
  const epochId = flags.epoch ?? `shift-${new Date().toISOString().slice(0, 10)}`;
  assertSafeUnitId(epochId);
  const windowMs =
    flags["window-ms"] !== undefined
      ? positiveNumber("window-ms", flags["window-ms"])
      : flags["window-minutes"] !== undefined
        ? positiveNumber("window-minutes", flags["window-minutes"]) * 60_000
        : undefined;
  const maxUnits = flags["max-units"] === undefined ? undefined : nonNegativeInt("max-units", flags["max-units"]);
  const parallel =
    flags.parallel === undefined ? undefined : Math.min(8, Math.max(1, Math.floor(positiveNumber("parallel", flags.parallel))));
  const hold = flags.hold === "true" || flags.hold === "1";
  const summary = await runShift({
    epochId,
    model,
    ...(windowMs === undefined ? {} : { windowMs }),
    ...(maxUnits === undefined ? {} : { maxUnits }),
    ...(parallel === undefined ? {} : { parallel }),
    ...(positional.length === 0 ? {} : { unitIds: positional }),
    ...(flags["crash-at"] === undefined ? {} : { crashAt: flags["crash-at"] }),
    hold
  });
  note(`shift ${summary.epochId}: ${summary.status} — attempted ${summary.attempted}, merged ${summary.merged}, rejected ${summary.rejected}, needs-human ${summary.needsHuman}, skipped ${summary.skipped}, ${(summary.durationMs / 1000).toFixed(1)} s`);
  note(`morning report: ${summary.reportPath}`);
  for (const unit of summary.units) {
    note(`  ${unit.unitId}: ${unit.phase}${unit.verdict ? ` (${unit.verdict}, killRate ${unit.killRate})` : ""}`);
  }
}

async function commandSchedule(): Promise<void> {
  const modeInfo = resolveMode(flags.mode);
  const now = flags.now ?? new Date().toISOString();
  note(`model: ${modeInfo.mode} — ${createModel(modeInfo.mode).label}`);
  note(`state root: ${runsRoot()}`);
  const result = await tick({ now, mode: modeInfo.mode, ...(flags["window-ms"] === undefined ? {} : { windowMs: positiveNumber("window-ms", flags["window-ms"]) }) });
  note(`due: ${result.dueReason ?? "n/a"} epoch=${result.epochId ?? "n/a"}`);
  note(`plan #1: queued=${result.firstPlan.queued} alreadyQueued=${result.firstPlan.alreadyQueued} skipped=${result.firstPlan.skipped}`);
  note(`plan #2 (same night, repeated cron firing): queued=${result.secondPlan.queued} alreadyQueued=${result.secondPlan.alreadyQueued} skipped=${result.secondPlan.skipped}`);
  for (const run of result.worker.runs) {
    note(`worker: run ${run.id} ${run.status}${run.error ? ` — ${run.error}` : ""}${run.output ? ` — ${run.output}` : ""}`);
  }
  note(`worker dispatched ${result.worker.dispatched} run(s); lastRunAt ${result.lastRunAt ?? "n/a"}; next due ${result.nextDueAt ?? "n/a"}`);
  if (result.shift === undefined) {
    note("scheduled run produced no shift summary — the reporter did not open the window or the run failed");
    process.exitCode = 1;
    return;
  }
  note(`shift ${result.shift.epochId}: ${result.shift.status} — attempted ${result.shift.attempted}, merged ${result.shift.merged}, rejected ${result.shift.rejected}, needs-human ${result.shift.needsHuman}, skipped ${result.shift.skipped}`);
  note(`morning report: ${result.shift.reportPath}`);
  for (const unit of result.shift.units) {
    note(`  ${unit.unitId}: ${unit.phase}${unit.verdict ? ` (${unit.verdict}, killRate ${unit.killRate})` : ""}`);
  }
}

function commandInspect(): void {
  note(`state root: ${runsRoot()}`);
  const units = loadState().units;
  if (Object.keys(units).length === 0) note("state.json: (empty)");
  for (const unitId of Object.keys(units)) note(`state ${stateLine(unitId)}`);
  for (const unitId of Object.keys(units)) {
    const checkpoints = checkpointSummary(unitId);
    note(`checkpoints ${unitId}: ${checkpoints.map((cp) => `${cp.phase}@${cp.superstep}→[${cp.next.join(",")}]`).join(" | ") || "(none)"}`);
    note(`checkpoint file ${unitId}: ${checkpointPath(unitId)}`);
  }
  const effects = readJsonLines<{ kind?: string; unitId?: string; killed?: boolean }>(effectsPath());
  const counts: Record<string, number> = {};
  for (const effect of effects) {
    const key = `${effect.kind ?? "?"}${effect.unitId ? `:${effect.unitId}` : ""}${effect.killed === undefined ? "" : effect.killed ? ":killed" : ":survived"}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  for (const [key, count] of Object.entries(counts).sort()) note(`effects ${key} = ${count}`);
  const phases: Record<string, number> = {};
  for (const rec of Object.values(units)) phases[rec.phase as Phase] = (phases[rec.phase] ?? 0) + 1;
  note(`phases ${JSON.stringify(phases)}`);
}

if (command === "run") await commandRun("run");
else if (command === "resume") await commandRun("resume");
else if (command === "shift") await commandShift();
else if (command === "schedule") await commandSchedule();
else if (command === "inspect") commandInspect();
else {
  console.log(`usage:
  node src/cli.ts run      [unitId ...] [--mode auto|live|scripted] [--crash-at probe:2|author] [--root DIR]
  node src/cli.ts resume   [unitId ...] [--mode auto|live|scripted] [--root DIR]
  node src/cli.ts shift    [unitId ...] [--epoch ID] [--window-minutes N|--window-ms N] [--max-units N] [--parallel N] [--hold] [--crash-at probe:2|author] [--mode ...] [--root DIR]
  node src/cli.ts schedule [--now ISO] [--mode auto|live|scripted] [--root DIR]
  node src/cli.ts inspect  [--root DIR]`);
}
