// The per-unit state machine as an Omega workflow graph.
//
//   input → scout → author → author_tests → plan_mutants → adversary → probe
//   probe ──(loop: not proven, ≤3 passes)──▶ author            (bounce: vacuous test)
//   probe ──(branch: proven)──▶ gatekeeper → gate_check ──(branch: OK)──▶ merge_pr → reporter
//   probe ──(fallback)──▶ reject_unit                            (vacuous after 3 passes)
//   gate_check ──(fallback)──▶ reject_unit                       (gate failed → needs-human)
//   reporter → chronicle → final
//
// Every checkpoint is written to runs/checkpoints/<unitId>.json by the onEvent saver before the
// next superstep starts, so a SIGKILL resumes at the round that was in flight.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import {
  AgentWorkflowRunner,
  agentStep,
  createOmega,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  workflowEdge,
  workflowLoopEdge,
  type AgentSpec,
  type AgentWorkflowRunOutput,
  type JsonValue,
  type AgentWorkflowStreamEvent,
  type ToolDefinition
} from "@future-agi/omega-core";
import { note } from "./log.ts";
import { buildAgents, type FleetAgents } from "./roles.ts";
import type { SpikeModel } from "./model.ts";
import { atomicWriteJson, appendEvent, checkpointLogPath, checkpointPath, readJsonLines, statePath } from "./store.ts";
import { createRoleTools } from "./tools.ts";
import type { Unit } from "./types.ts";
import { dirname } from "node:path";

export const UNIT_WORKFLOW_ID = "night-proof-unit";
export const MAX_AUTHOR_PASSES = 3; // first pass + 2 bounces, per the design's bounce budget

export function unitWorkflow(agents: FleetAgents, tools: Record<string, ToolDefinition>) {
  const tool = (name: string): ToolDefinition => {
    const definition = tools[name];
    if (definition === undefined) throw new Error(`Missing workflow tool ${name}.`);
    return definition;
  };
  return defineWorkflow({
    id: UNIT_WORKFLOW_ID,
    name: "Night Proof unit",
    description: "Author → mutate → prove → gate → merge|reject for one coverage unit.",
    outputNodeId: "final",
    steps: [
      inputStep(),
      agentStep("scout", agents.scout, { input: { unit: "{{input}}" } }),
      agentStep("author", agents.author, {
        input: { unit: "{{input}}", brief: "{{nodes.scout.content}}", feedback: "{{nodes.probe.content}}" }
      }),
      toolStep("author_tests", tool("author_tests"), {
        arguments: { unitId: "{{input.unitId}}", instruction: "{{nodes.author.content}}" }
      }),
      toolStep("plan_mutants", tool("plan_mutants"), { arguments: { unitId: "{{input.unitId}}" } }),
      agentStep("adversary", agents.adversary, {
        input: {
          unit: "{{input}}",
          sites: "{{nodes.plan_mutants.content}}",
          test: "{{nodes.author_tests.content}}"
        }
      }),
      toolStep("probe", tool("run_mutants"), {
        arguments: { unitId: "{{input.unitId}}", plan: "{{nodes.adversary.content}}" }
      }),
      agentStep("gatekeeper", agents.gatekeeper, {
        input: { unit: "{{input}}", proof: "{{nodes.probe.content}}" }
      }),
      toolStep("gate_check", tool("gate_check"), {
        arguments: { unitId: "{{input.unitId}}", verdictNote: "{{nodes.gatekeeper.content}}" }
      }),
      toolStep("merge_pr", tool("merge_pr"), { arguments: { unitId: "{{input.unitId}}" } }),
      toolStep("reject_unit", tool("reject_unit"), { arguments: { unitId: "{{input.unitId}}" } }),
      agentStep("reporter", agents.reporter, {
        input: {
          unit: "{{input}}",
          proof: "{{nodes.probe.content}}",
          gate: "{{nodes.gate_check.content}}",
          closing: "{{nodes.reject_unit.content}}"
        }
      }),
      toolStep("chronicle", tool("chronicle"), {
        arguments: { unitId: "{{input.unitId}}", note: "{{nodes.reporter.content}}" }
      }),
      outputStep("final", {
        input: {
          unitId: "{{input.unitId}}",
          phase: "{{nodes.chronicle.content.phase}}",
          verdict: "{{nodes.probe.content.verdict}}",
          gate: "{{nodes.gate_check.content.gateStatus}}",
          line: "{{nodes.chronicle.content.line}}"
        }
      })
    ],
    edges: [
      workflowEdge("input", "scout"),
      workflowEdge("scout", "author"),
      workflowEdge("author", "author_tests"),
      workflowEdge("author_tests", "plan_mutants"),
      workflowEdge("plan_mutants", "adversary"),
      workflowEdge("adversary", "probe"),
      workflowLoopEdge("probe", "author", {
        id: "bounce",
        label: "bounce: vacuous or broken test goes back to the Author",
        until: {
          any: [
            { path: "output.content.verdict", equals: "proven" },
            { path: "output.content.verdict", equals: "unverifiable" }
          ]
        },
        maxPasses: MAX_AUTHOR_PASSES
      }),
      workflowEdge("probe", "gatekeeper", {
        kind: "branch",
        condition: { path: "output.content.verdict", equals: "proven" }
      }),
      workflowEdge("probe", "reject_unit", { kind: "fallback" }),
      workflowEdge("gatekeeper", "gate_check"),
      workflowEdge("gate_check", "merge_pr", {
        kind: "branch",
        condition: { path: "output.content.gateStatus", equals: "OK" }
      }),
      workflowEdge("gate_check", "reject_unit", { kind: "fallback" }),
      workflowEdge("merge_pr", "reporter"),
      workflowEdge("reject_unit", "reporter"),
      workflowEdge("reporter", "chronicle"),
      workflowEdge("chronicle", "final")
    ]
  });
}

/** Writes every checkpoint atomically before the next superstep starts (the runner awaits onEvent). */
export function checkpointSaver(unitId: string) {
  return (event: AgentWorkflowStreamEvent): void => {
    if (event.kind !== "workflow.checkpointed" || event.checkpoint === undefined) return;
    const checkpoint = event.checkpoint;
    atomicWriteJson(checkpointPath(unitId), {
      workflowRunId: event.workflowRunId,
      savedAt: new Date().toISOString(),
      checkpoint
    });
    const logPath = checkpointLogPath(unitId);
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(
      logPath,
      `${JSON.stringify({
        at: new Date().toISOString(),
        phase: checkpoint.phase,
        superstep: checkpoint.superstep,
        completed: checkpoint.completedNodeIds,
        next: checkpoint.nextNodeIds
      })}\n`
    );
    appendEvent({
      event: "checkpoint",
      unitId,
      phase: checkpoint.phase,
      superstep: checkpoint.superstep,
      next: [...checkpoint.nextNodeIds],
      workflowRunId: event.workflowRunId
    });
    note(`checkpoint ${unitId}: ${checkpoint.phase} @ superstep ${checkpoint.superstep}, next [${checkpoint.nextNodeIds.join(", ")}]`);
  };
}

export interface SavedCheckpoint {
  workflowRunId: string;
  savedAt: string;
  checkpoint: {
    phase: string;
    superstep: number;
    id: string;
    state: { input: unknown };
    [key: string]: unknown;
  };
}

export function readCheckpoint(unitId: string): SavedCheckpoint | undefined {
  const path = checkpointPath(unitId);
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as SavedCheckpoint;
}

export function checkpointSummary(unitId: string): { phase: string; superstep: number; completed: string[]; next: string[] }[] {
  return readJsonLines<{ phase: string; superstep: number; completed: string[]; next: string[] }>(checkpointLogPath(unitId));
}

export interface RunUnitOptions {
  model: SpikeModel;
  crashAt?: string;
}

export interface RunUnitResult {
  unitId: string;
  status: string;
  resumed: boolean;
  phase: string | undefined;
  carriedOver: string[];
  ranAfterResume: string[];
  output: unknown;
}

function agentList(agents: FleetAgents): AgentSpec[] {
  return [agents.scout, agents.author, agents.adversary, agents.gatekeeper, agents.reporter];
}

function summarize(unitId: string, run: AgentWorkflowRunOutput, resumed: boolean, checkpointSuperstep?: number): RunUnitResult {
  const state = JSON.parse(readFileSync(statePath(), "utf8")) as { units: Record<string, { phase: string }> };
  const { carried, after } = resumeCarried(run, checkpointSuperstep);
  return {
    unitId,
    status: run.status,
    resumed,
    phase: state.units[unitId]?.phase,
    carriedOver: carried,
    ranAfterResume: after,
    output: run.output
  };
}

function resumeCarried(run: AgentWorkflowRunOutput, checkpointSuperstep?: number): { carried: string[]; after: string[] } {
  if (checkpointSuperstep === undefined) {
    return { carried: [], after: run.steps.map((step) => step.nodeId) };
  }
  return {
    carried: run.steps.filter((step) => step.superstep <= checkpointSuperstep).map((step) => step.nodeId),
    after: run.steps.filter((step) => step.superstep > checkpointSuperstep).map((step) => step.nodeId)
  };
}

/**
 * Run one unit through the real Omega workflow runner. If a checkpoint exists on disk the run is
 * resumed from it; otherwise it starts fresh. Omega re-runs the step that was in flight, and every
 * tool step is re-entrant, so completed phases and mutants are skipped.
 */
export async function runUnit(unit: Unit, options: RunUnitOptions): Promise<RunUnitResult> {
  const model = options.model;
  const agents = buildAgents(model.provider.id);
  const roleTools = createRoleTools({ ...(options.crashAt === undefined ? {} : { crashAt: options.crashAt }) });
  const byName = Object.fromEntries(roleTools.map((definition) => [definition.name, definition]));
  const flow = unitWorkflow(agents, byName);
  const app = createOmega({ providers: [model.provider], tools: roleTools });
  const runner = new AgentWorkflowRunner({
    runtime: app.runtime,
    agents: agentList(agents),
    onEvent: checkpointSaver(unit.unitId),
    // The spike's tool steps are re-entrant by construction (they check runs/state.json first), and
    // the Adversary's whole point is that an interrupted probe re-enters and skips recorded mutants.
    // A tool journal would refuse a "started" non-idempotent tool on resume; that is not this design.
    journal: false,
    maxSupersteps: 40
  });

  const saved = readCheckpoint(unit.unitId);
  if (saved === undefined) {
    const run = await runner.run(flow.workflow, { input: unit as unknown as JsonValue });
    return summarize(unit.unitId, run, false);
  }

  note(`u ${unit.unitId}: resuming from ${saved.checkpoint.phase} checkpoint at superstep ${saved.checkpoint.superstep} (workflow run ${saved.workflowRunId})`);
  const run = await runner.resume(flow.workflow, { input: saved.checkpoint.state.input as never }, { checkpoint: saved.checkpoint as never });
  return summarize(unit.unitId, run, true, saved.checkpoint.superstep);
}
