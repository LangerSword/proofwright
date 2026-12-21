#!/usr/bin/env node
// Pull-the-plug rehearsal for the integrated Night Proof fleet.
//
// Scenario A (probe crash): unit U1 is merged first; then U2 runs and the process SIGKILLs itself
// just before mutant 2/3. A fresh process resumes: U1 is skipped without touching its checkpoint,
// the probe step re-enters and skips the mutant already recorded, then finishes the unit.
//
// Scenario B (author crash): the process SIGKILLs itself while the Author step is in flight.
// The step re-runs on resume (the interrupted pass never finished), then the unit completes.
//
// Runs in fixture-author + local-gate mode so it needs no credentials and no network:
//   node scripts/crash-test.ts
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CLI = join(ROOT, "src", "cli.ts");
const U1 = "np-src-pricing-shipping-L6-L11";
const U2 = "np-src-pricing-discount-L19-L22";

interface RunResult {
  status: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

function fleet(args: string[], { root, env = {} }: { root: string; env?: Record<string, string> }): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, ...args, "--mode", "scripted", "--root", root], {
      cwd: ROOT,
      env: { ...process.env, NIGHT_PROOF_AUTHOR_MODE: "fixture", NIGHT_PROOF_GATE: "local", ...env }
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("exit", (status, signal) => resolvePromise({ status, signal, stdout, stderr }));
    child.on("error", (error) => resolvePromise({ status: null, signal: null, stdout, stderr: String(error) }));
  });
}

interface Effect {
  kind?: string;
  unitId?: string;
  pass?: number;
  id?: string;
  killed?: boolean;
}

function effects(root: string): Effect[] {
  const path = join(ROOT, root, "effects.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Effect);
}

function count(list: Effect[], predicate: (effect: Effect) => boolean): number {
  return list.filter(predicate).length;
}

function eventsOf(root: string): { event?: string; unitId?: string }[] {
  const dir = join(ROOT, root);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name));
  return files.flatMap((name) =>
    readFileSync(join(dir, name), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { event?: string; unitId?: string })
  );
}

let failures = 0;
function check(label: string, condition: boolean, detail = ""): void {
  console.log(`  ${condition ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!condition) failures += 1;
}

function grep(text: string, needle: string): string[] {
  return text.split("\n").filter((line) => line.includes(needle));
}

// ---------------------------------------------------------------------------------------------
// Scenario A: SIGKILL mid-probe, before mutant 2 of 3
// ---------------------------------------------------------------------------------------------
const rootA = "runs/crash-test-a";
rmSync(join(ROOT, rootA), { recursive: true, force: true });

console.log("== Scenario A: SIGKILL mid-probe (mutant 2/3) ==");
const first = await fleet(["run", U1], { root: rootA });
check(`${U1} run exits 0`, first.status === 0, `exit ${first.status}`);
const before = effects(rootA);
check("U1 merged", /phase=merged/.test(first.stdout));
check("U1 ran 3 mutant runs", count(before, (e) => e.kind === "mutant.run" && e.unitId === U1) === 3);

const crash = await fleet(["run", U1, U2, "--crash-at", "probe:2"], { root: rootA });
console.log([...grep(crash.stdout, "skip"), ...grep(crash.stdout, "crash.injected")].join("\n"));
check("crash child died by SIGKILL", crash.signal === "SIGKILL" || crash.status === null, `status=${crash.status} signal=${crash.signal}`);
const afterCrash = effects(rootA);
check("U2 recorded 1 mutant before the crash", count(afterCrash, (e) => e.kind === "mutant.run" && e.unitId === U2) === 1);

const resume = await fleet(["resume", U1, U2], { root: rootA });
console.log([...grep(resume.stdout, "resume"), ...grep(resume.stdout, "skipping")].join("\n"));
check("resume exits 0", resume.status === 0, `exit ${resume.status}`);
check("U1 skipped as merged, not resumed", /resume np-src-pricing-shipping-L6-L11: merged — completed, skipped/.test(resume.stdout));
check("U2 resumed from a checkpoint", /resume np-src-pricing-discount-L19-L22: checkpoint found — resuming from it/.test(resume.stdout));
check("U2 skipped the mutant already recorded", /skipping 1\/3 mutant\(s\) already recorded/.test(resume.stdout));
const afterResume = effects(rootA);
const u2Mutants = afterResume.filter((e) => e.kind === "mutant.run" && e.unitId === U2);
const u2Keys = new Set(u2Mutants.map((e) => e.id));
check("U2 ran exactly 3 mutants with no id repeated", u2Mutants.length === 3 && u2Keys.size === 3, `total ${u2Mutants.length}, unique ${u2Keys.size}`);
check("U2 merged after resume", new RegExp(`state ${U2}: phase=merged`).test(resume.stdout));
const stateA = JSON.parse(readFileSync(join(ROOT, rootA, "state.json"), "utf8")) as {
  units: Record<string, { phase: string; probe?: { results: unknown[] } }>;
};
check("state.json: U1 and U2 merged", stateA.units[U1]?.phase === "merged" && stateA.units[U2]?.phase === "merged");
check("state.json: U2 probe has 3 results", stateA.units[U2]?.probe?.results.length === 3);

// ---------------------------------------------------------------------------------------------
// Scenario B: SIGKILL while the Author step is in flight
// ---------------------------------------------------------------------------------------------
const rootB = "runs/crash-test-b";
rmSync(join(ROOT, rootB), { recursive: true, force: true });
console.log("\n== Scenario B: SIGKILL mid-author (Author step in flight) ==");
const crashB = await fleet(["run", U1, "--crash-at", "author"], { root: rootB, env: { NIGHT_PROOF_FIXTURE_DELAY_MS: "1500" } });
console.log(grep(crashB.stdout, "crash.injected").join("\n"));
check("author-crash child died by SIGKILL", crashB.signal === "SIGKILL" || crashB.status === null, `status=${crashB.status} signal=${crashB.signal}`);
const resumeB = await fleet(["resume", U1], { root: rootB });
console.log(grep(resumeB.stdout, "checkpoint found").join("\n"));
check("resume after author crash exits 0", resumeB.status === 0, `exit ${resumeB.status}`);
check("unit completed after the in-flight author step re-ran", new RegExp(`state ${U1}: phase=merged`).test(resumeB.stdout));
const eventsB = eventsOf(rootB);
const countEvent = (name: string): number => eventsB.filter((e) => e.event === name).length;
check(
  "crash was injected once and the in-flight author pass re-ran after resume",
  countEvent("crash.injected") === 1 && countEvent("author.fixture") === 1,
  `crash.injected=${countEvent("crash.injected")} author.fixture=${countEvent("author.fixture")}`
);

console.log(failures === 0 ? "\nCRASH-RESUME OK" : `\nCRASH-RESUME FAILED (${failures} check(s))`);
process.exitCode = failures === 0 ? 0 : 1;
