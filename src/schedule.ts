// Nightly window: an Omega durable-task schedule (daily cadence, anchored at 00:30 IST) queues one
// durable run per night, at most once per epoch; a DurableRunWorker drains it. The run is the
// Reporter wearing the cron hat, and its one job is to call open_shift_window(epochId).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DurableRunController,
  DurableRunDueTaskScheduler,
  DurableRunWorker,
  FileDurableRunStore,
  createOmega,
  runDueOmegaDurableTaskSchedules,
  type DurableRunRecord,
  type OmegaDurableTaskSchedule
} from "@future-agi/omega-core";
import { note } from "./log.ts";
import { createModel, type ModelMode } from "./model.ts";
import { buildAgents } from "./roles.ts";
import { SHIFT_WINDOW_MS, createOpenShiftWindowTool, type ShiftSummary } from "./shift.ts";
import { atomicWriteJson, runsRoot } from "./store.ts";

/** 2026-12-20T19:00Z is 2026-12-21 00:30 IST: the window the schedule last closed. */
export const SHIFT_SCHEDULE: OmegaDurableTaskSchedule = {
  scheduleId: "proofwright-shift",
  taskId: "shift",
  cadence: "daily",
  lastRunAt: "2026-12-20T19:00:00.000Z",
  epochPrefix: "shift",
  metadata: { windowStartIst: "00:30", windowEndIst: "07:00", windowMs: SHIFT_WINDOW_MS }
};

export function scheduleFile(): string {
  return join(runsRoot(), "nightly.schedule.json");
}

export function readSchedule(): OmegaDurableTaskSchedule {
  const path = scheduleFile();
  if (!existsSync(path)) {
    mkdirSync(runsRoot(), { recursive: true });
    writeFileSync(path, `${JSON.stringify(SHIFT_SCHEDULE, null, 2)}\n`);
    return SHIFT_SCHEDULE;
  }
  return JSON.parse(readFileSync(path, "utf8")) as OmegaDurableTaskSchedule;
}

function writeSchedule(next: OmegaDurableTaskSchedule): void {
  atomicWriteJson(scheduleFile(), next);
}

function advanceSchedule(current: OmegaDurableTaskSchedule, runs: readonly DurableRunRecord[]): OmegaDurableTaskSchedule {
  const ranUntil = runs
    .filter((record) => record.status === "succeeded" && record.metadata?.durableTaskScheduleId === current.scheduleId)
    .map((record) => (record.metadata?.durableTaskScheduleDueState as { nextRunAt?: string } | undefined)?.nextRunAt)
    .filter((dueAt): dueAt is string => dueAt !== undefined)
    .sort()
    .at(-1);
  if (ranUntil !== undefined && ranUntil > (current.lastRunAt ?? "")) {
    const next = { ...current, lastRunAt: ranUntil };
    writeSchedule(next);
    return next;
  }
  return current;
}

export interface TickResult {
  dueReason: string | undefined;
  epochId: string | undefined;
  firstPlan: { queued: number; alreadyQueued: number; skipped: number };
  secondPlan: { queued: number; alreadyQueued: number; skipped: number };
  worker: { dispatched: number; runs: { id: string; status: string; output: string | undefined; error: string | undefined }[] };
  lastRunAt: string | undefined;
  nextDueAt: string | undefined;
  shift: ShiftSummary | undefined;
}

/** Cron entry point: plan (proves at-most-once per epoch), drain, advance lastRunAt. */
export async function tick(options: { now: string; mode: ModelMode; windowMs?: number }): Promise<TickResult> {
  const current = readSchedule();
  const model = createModel(options.mode);
  const agents = buildAgents(model.provider.id);
  const windowMs = options.windowMs ?? Number(current.metadata?.windowMs ?? SHIFT_WINDOW_MS);
  const openShift = createOpenShiftWindowTool({ model, windowMs });
  const app = createOmega({ providers: [model.provider], tools: [openShift] });
  const store = new FileDurableRunStore(join(runsRoot(), "durable-runs.json"));
  const controller = new DurableRunController({ runtime: app.runtime, store });
  const queue = new DurableRunDueTaskScheduler({
    controller,
    resolveRun: (plan) => ({
      agent: agents.reporterShift,
      input: {
        input: JSON.stringify({
          epochId: plan.nextEpochId,
          window: "00:30–07:00 IST",
          instruction: "Open the Proofwright shift window for this epoch: call open_shift_window with epochId, then summarize the shift it returns."
        })
      },
      metadata: { scheduleId: current.scheduleId }
    })
  });

  note(`schedule ${current.scheduleId}: planning at ${options.now} (lastRunAt ${current.lastRunAt ?? "none"})`);
  const first = await runDueOmegaDurableTaskSchedules({ schedules: [current], queue, now: options.now });
  const second = await runDueOmegaDurableTaskSchedules({ schedules: [current], queue, now: options.now });
  const record = first.records[0];

  const worker = new DurableRunWorker({ controller, workerId: "proofwright-cron" }).run();
  const drained = await worker;
  const advanced = advanceSchedule(current, drained.runs);

  const shiftPath = record?.nextEpochId === undefined ? undefined : join(runsRoot(), "shifts", `${record.nextEpochId}.json`);
  const shift = shiftPath !== undefined && existsSync(shiftPath) ? (JSON.parse(readFileSync(shiftPath, "utf8")) as ShiftSummary) : undefined;
  const nextDueAt = advanced.lastRunAt === undefined ? undefined : new Date(Date.parse(advanced.lastRunAt) + 24 * 60 * 60 * 1000).toISOString();

  return {
    dueReason: record?.dueReason,
    epochId: record?.nextEpochId,
    firstPlan: { queued: first.counts.queued, alreadyQueued: first.counts.alreadyQueued, skipped: first.counts.skipped },
    secondPlan: { queued: second.counts.queued, alreadyQueued: second.counts.alreadyQueued, skipped: second.counts.skipped },
    worker: {
      dispatched: drained.dispatched,
      runs: drained.runs.map((run) => ({
        id: run.id,
        status: run.status,
        output: typeof run.output?.content === "string" ? run.output.content : undefined,
        error: run.error
      }))
    },
    lastRunAt: advanced.lastRunAt,
    nextDueAt,
    shift
  };
}
