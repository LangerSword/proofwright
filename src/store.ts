// Durable state store for the spike: runs/state.json (atomic writes) + runs/<date>.jsonl
// (append-only run log) + runs/checkpoints/<unitId>.json (Omega workflow checkpoints).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { JsonObject } from "@future-agi/omega-core";
import type { Phase, ProbeState, StateFile, Unit, UnitRecord } from "./types.ts";

/** The spike package root (src/..), independent of the directory the command is started from. */
export const SPIKE_ROOT = resolve(import.meta.dirname, "..");

/** All spike state lives under one root so a scheduled shift can run against a clean ledger. */
export function runsRoot(): string {
  return process.env.PROOFWRIGHT_RUNS === undefined ? join(SPIKE_ROOT, "runs") : resolve(process.env.PROOFWRIGHT_RUNS);
}

export function statePath(): string {
  return join(runsRoot(), "state.json");
}

export function checkpointPath(unitId: string): string {
  return join(runsRoot(), "checkpoints", `${unitId}.json`);
}

export function checkpointLogPath(unitId: string): string {
  return join(runsRoot(), "checkpoints", `${unitId}.jsonl`);
}

export function effectsPath(): string {
  return join(runsRoot(), "effects.jsonl");
}

export function reportLinesPath(): string {
  return join(runsRoot(), "report-lines.jsonl");
}

export function todayLogPath(): string {
  return join(runsRoot(), `${new Date().toISOString().slice(0, 10)}.jsonl`);
}

export function atomicWriteJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

function freshRecord(): UnitRecord {
  const at = new Date().toISOString();
  return { phase: "queued", author: { passes: 0 }, history: [{ phase: "queued", at }], updatedAt: at };
}

export function emptyState(): StateFile {
  return { version: 1, prCounter: 100, updatedAt: new Date().toISOString(), units: {} };
}

export function loadState(): StateFile {
  const path = statePath();
  if (!existsSync(path)) return emptyState();
  return JSON.parse(readFileSync(path, "utf8")) as StateFile;
}

export function saveState(state: StateFile): void {
  state.updatedAt = new Date().toISOString();
  atomicWriteJson(statePath(), state);
}

/** Read-modify-write one unit record. Every mutation lands on disk before the caller continues. */
export function updateUnit(unitId: string, mutate: (record: UnitRecord) => void): UnitRecord {
  const state = loadState();
  const record = state.units[unitId] ?? freshRecord();
  mutate(record);
  record.updatedAt = new Date().toISOString();
  state.units[unitId] = record;
  saveState(state);
  return record;
}

export function setPhase(unitId: string, phase: Phase, note?: string): UnitRecord {
  const record = updateUnit(unitId, (r) => {
    r.phase = phase;
    r.history.push({ phase, at: new Date().toISOString(), ...(note === undefined ? {} : { note }) });
  });
  appendEvent({ event: "phase", unitId, phase, ...(note === undefined ? {} : { note }) });
  return record;
}

export function patchProbe(unitId: string, patch: (probe: ProbeState) => void): UnitRecord {
  return updateUnit(unitId, (r) => {
    if (r.probe === undefined) r.probe = { pass: 0, sites: [], results: [] };
    patch(r.probe);
  });
}

/** Append one event to runs/<YYYY-MM-DD>.jsonl. Append-only; never rewritten. */
export function appendEvent(event: JsonObject): void {
  const line = { ts: new Date().toISOString(), ...event };
  const path = todayLogPath();
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
}

export function appendEffect(effect: JsonObject): void {
  const path = effectsPath();
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ ts: new Date().toISOString(), ...effect })}\n`);
}

export function readJsonLines<T = JsonObject>(path: string): T[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as T);
}

export function unitRecords(): [string, UnitRecord][] {
  return Object.entries(loadState().units);
}

export function requireUnit(queue: readonly Unit[], unitId: string): Unit {
  const unit = queue.find((u) => u.unitId === unitId);
  if (unit === undefined) throw new Error(`Unit ${unitId} is not in the scout queue.`);
  return unit;
}
