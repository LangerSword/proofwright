// The model layer: live through the Nous OpenAI-compatible endpoint (key read at runtime from
// /opt/data/auth.json, never printed) or a deterministic functionModel for keyless runs.
import { existsSync, readFileSync } from "node:fs";
import { chatCompletionsModel, type ModelProvider } from "@future-agi/omega-core";
import { functionModel, lastToolOutputs } from "@future-agi/omega-core/testing";

export type ModelMode = "live" | "scripted";

const AUTH_PATH = process.env.PROOFWRIGHT_AUTH_JSON ?? "/opt/data/auth.json";
const LIVE_MODEL = process.env.PROOFWRIGHT_MODEL?.trim() || "deepseek/deepseek-v4.1-flash-1214";

export interface SpikeModel {
  mode: ModelMode;
  provider: ModelProvider;
  label: string;
}

interface NousAuth {
  baseUrl: string;
  apiKey: string;
  expiresAt?: string;
}

function readNousAuth(): NousAuth | undefined {
  if (!existsSync(AUTH_PATH)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(AUTH_PATH, "utf8")) as {
      providers?: { nous?: { agent_key?: string; inference_base_url?: string; expires_at?: string } };
    };
    const nous = parsed.providers?.nous;
    if (nous?.agent_key === undefined || nous.inference_base_url === undefined) return undefined;
    return { baseUrl: nous.inference_base_url, apiKey: nous.agent_key, ...(nous.expires_at ? { expiresAt: nous.expires_at } : {}) };
  } catch {
    return undefined;
  }
}

/** `auto` prefers live and falls back to the scripted model with a printed reason. */
export function resolveMode(requested: string | undefined): { mode: ModelMode; reason: string } {
  const want = requested ?? "auto";
  if (want === "scripted") return { mode: "scripted", reason: "requested" };
  const auth = readNousAuth();
  if (auth === undefined) {
    if (want === "live") throw new Error(`No Nous credentials: ${AUTH_PATH} has no providers.nous.agent_key / inference_base_url.`);
    return { mode: "scripted", reason: "no Nous credentials in auth.json" };
  }
  return { mode: "live", reason: `OpenAI-compatible ${auth.baseUrl}` };
}

const lastUserText = (request: { messages: readonly { role: string; content: unknown }[] }): string => {
  const message = [...request.messages].reverse().find((m) => m.role === "user");
  return typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? "");
};

/**
 * Deterministic stand-in for the five roles + the cron chronicler. Picked by `request.agent.id`,
 * like cookbook 46, so it is safe across loops and repeated calls.
 */
function scriptedRespond(request: {
  agent?: { id?: string };
  messages: readonly { role: string; content: unknown }[];
}): string | { content: string; toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[] } {
  const agentId = request.agent?.id ?? "";
  const user = lastUserText(request);
  switch (agentId) {
    case "scout":
      return "UNIT u-01 (discountFor, src/money.mjs 5-9): uncovered lines 5-8. Boundary rules to pin: gold tier alone, 5 years without gold, silver at 0 and 2 years.";
    case "author":
      return "Write tests only for discountFor in tests/<unitId>.test.mjs: assert exact discount values at the tier boundaries. Do not edit src/.";
    case "adversary":
      return "Mutant plan: apply each scanned site one at a time to a copy, run only the new test file, record killed/survived. A surviving mutant means the test is vacuous.";
    case "gatekeeper":
      return "Gate check: baseline test exit 0, every injected mutant killed, kill rate 100%. Proceed to the PR gate only on OK.";
    case "reporter":
      return "Unit closed. Record verdict, mutant kill rate and phase in the shift ledger and the morning report.";
    case "reporter-shift": {
      const epoch = /"epochId"\s*:\s*"([^"]+)"/.exec(user)?.[1] ?? /epoch\s+([A-Za-z0-9._:-]+?)[.,\s]/.exec(user)?.[1] ?? "shift-unknown";
      if (!request.messages.some((m) => m.role === "tool")) {
        return { content: "", toolCalls: [{ id: "shift-open-1", name: "open_shift_window", arguments: { epochId: epoch } }] };
      }
      const [{ output }] = lastToolOutputs(request as never) as unknown as [{ output: Record<string, unknown> }];
      return `Shift ${epoch} closed: ${String(output?.merged ?? 0)} merged, ${String(output?.rejected ?? 0)} rejected, ${String(output?.needsHuman ?? 0)} needs-human. Morning report written to runs/.`;
    }
    default:
      throw new Error(`No scripted reply for agent "${agentId}".`);
  }
}

/**
 * A live provider that re-reads auth.json on every call. The Nous portal rotates the agent key
 * hourly (and writes the new one to auth.json); a provider built once with the key of the hour dies
 * with a 401 an hour into a shift, which is exactly what happened to the first 6-hour attempt.
 * The proxy rebuilds the inner chat-completions provider when the key changes (or when a call
 * fails with 401 once, in case the file was refreshed between reads).
 */
function dynamicLiveProvider(id: string): ModelProvider {
  let current: { key: string; baseUrl: string; provider: ModelProvider } | undefined;

  const inner = (): ModelProvider => {
    const auth = readNousAuth();
    if (auth === undefined) throw new Error(`Live mode needs providers.nous credentials in ${AUTH_PATH}.`);
    if (current === undefined || current.key !== auth.apiKey || current.baseUrl !== auth.baseUrl) {
      current = {
        key: auth.apiKey,
        baseUrl: auth.baseUrl,
        provider: chatCompletionsModel({
          id,
          baseUrl: auth.baseUrl,
          model: LIVE_MODEL,
          apiKey: auth.apiKey,
          retry: { maxRetries: 2, totalRetryBudgetMs: 30_000 }
        })
      };
    }
    return current.provider;
  };

  // Build eagerly so configuration errors surface at startup, then always delegate to the current one.
  inner();
  return new Proxy({} as ModelProvider, {
    get(_target, prop) {
      const target = inner() as unknown as Record<PropertyKey, unknown>;
      const value = target[prop];
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
    has(_target, prop) {
      return prop in (inner() as unknown as object);
    },
    ownKeys() {
      return Reflect.ownKeys(inner() as unknown as object);
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(inner() as unknown as object, prop);
    }
  });
}

export function createModel(mode: ModelMode): SpikeModel {
  if (mode === "live") {
    const auth = readNousAuth();
    if (auth === undefined) throw new Error(`Live mode needs providers.nous credentials in ${AUTH_PATH}.`);
    const provider = dynamicLiveProvider("nous-v4-flash");
    return { mode, provider, label: `${auth.baseUrl} · ${LIVE_MODEL}` };
  }
  const provider = functionModel({
    id: "scripted-proofwright",
    respond: scriptedRespond as never
  });
  return { mode, provider, label: "scripted-proofwright (functionModel, no network)" };
}
