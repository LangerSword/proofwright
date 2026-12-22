/**
 * tirionWorker.ts — headless Tirion driver for Proofwright's Author role.
 *
 * Runs one prompt file through Sonar's Tirion CLI in non-interactive mode:
 *
 *   tirion --prompt @<abs prompt> --format result-json \
 *          --prompt-permission-mode fail-on-ask --timeout <sec> --cd <cwd> --quiet
 *
 * Safety properties:
 *  - argv is an array passed to spawn(..., { shell: false }); no shell interpolation.
 *  - model / profile / session values are separate argv elements, validated for NUL/newlines.
 *  - the API key is only ever placed in the child environment, never in argv.
 *  - stdin is /dev/null so Tirion does not wait for piped input.
 *  - --prompt-permission-mode fail-on-ask is the default: an unattended run never
 *    approves an approval request; it exits 1 with exit_classification=permission_fail.
 *  - Tirion's own --timeout is set from timeoutMs, plus a hard watchdog (SIGTERM then
 *    SIGKILL) as a backstop if the CLI hangs before honouring its timeout.
 *
 * Exit-code mapping (docs: https://www.tirioncode.com/docs/automation/):
 *   0   -> completed              ok
 *   1   -> failed / permission_fail / incomplete / budget_cap / structured_output_invalid
 *   2   -> usage_error            bad flags / malformed command
 *   3   -> not_found              unknown session id or slash command
 *   75  -> retryable              provider connection lost; safe to run again
 *   130 -> cancelled              SIGINT
 *   143 -> timeout                --timeout expiry or SIGTERM
 *
 * Never trust a Tirion success as proof: the caller must still run the module tests
 * and the Adversary's mutation checks. This module only reports what the CLI said.
 */

import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_TIRION_BIN = process.env.TIRION_BIN?.trim() || 'tirion';
export const DEFAULT_KEY_ENV = 'TIRION_NOUS_KEY';

export type TirionPermissionMode = 'fail-on-ask' | 'allow-and-record' | 'auto-approve-ask';
export type TirionAccess = 'manual' | 'workspace' | 'auto' | 'full';
export type TirionFormat = 'result-json' | 'jsonl' | 'text';

export type TirionTaskOutcome =
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'retryable'
  | 'permission_fail'
  | 'budget_cap'
  | 'structured_output_invalid'
  | 'cancelled'
  | 'timeout'
  | 'usage_error'
  | 'not_found'
  | 'parse_error'
  | 'binary_missing'
  | 'spawn_error';

/**
 * Provider wiring. Nothing here is required if the machine's default Tirion
 * user settings already select a provider and model.
 *
 * For the Proofwright Nous endpoint, a minimal user-settings TOML is:
 *
 *   [provider_profiles.nous]
 *   service = "openai_compatible"
 *   base_url = "https://inference-api.nousresearch.com/v1"
 *   authentication = { primary = { source = "environment", name = "TIRION_NOUS_KEY" } }
 *
 *   [model_profiles.proofwright]
 *   provider_profile = "nous"
 *   base_model = "deepseek/deepseek-v4.1-flash-1214"
 *
 *   [roles]
 *   build = "proofwright"
 *
 * Put the key in TIRION_NOUS_KEY in the parent environment (or pass apiKey for
 * a child-only value). It is never written to argv or logs by this module.
 */
export interface TirionProviderConfig {
  /** Absolute (or cwd-relative) path to the user-settings TOML. Sets TIRION_SETTINGS_PATH. */
  settingsPath?: string;
  /** Saved Provider profile name, passed as --build-provider-profile. */
  providerProfile?: string;
  /** OpenAI-compatible base URL; exported as OPENAI_COMPATIBLE_BASE_URL for the child. */
  baseUrl?: string;
  /** Environment variable the settings file references for the key. Default TIRION_NOUS_KEY. */
  apiKeyEnv?: string;
  /** Optional key value placed only in the child env under apiKeyEnv. Prefer the inherited env. */
  apiKey?: string;
  /** Extra environment for the child (e.g. TIRION_BUILD_PROVIDER_PROFILE). */
  env?: Record<string, string>;
}

export interface TirionTaskOptions {
  /** Prompt file to attach via --prompt @file. Relative paths resolve against cwd. */
  promptFile: string;
  /** Workspace directory for the run. Passed to spawn cwd and --cd. */
  cwd: string;
  /** Wall-clock budget in milliseconds. Converted to whole seconds for --timeout (rounded up, min 1). */
  timeoutMs: number;
  /** Existing session id to continue with --resume <id>. */
  sessionId?: string;
  /** Base model override for this run, passed as --build-base-model. */
  model?: string;
  providerConfig?: TirionProviderConfig;
  /** Tirion executable. Defaults to $TIRION_BIN or "tirion". */
  bin?: string;
  /** Defaults to fail-on-ask. */
  permissionMode?: TirionPermissionMode;
  /** Optional --access value. Leave unset to use the machine's configured access. */
  access?: TirionAccess;
  /** Defaults to result-json. */
  format?: TirionFormat;
  /** Do not keep a durable session on disk (--ephemeral). Cannot be resumed. */
  ephemeral?: boolean;
  /** Extra argv appended verbatim (e.g. ['--allow-network=github.com']). */
  extraArgs?: string[];
  /** Pass --quiet (default true). */
  quiet?: boolean;
  /** Extra child environment; merged last and wins over other env defaults. */
  env?: Record<string, string>;
  /** Extra grace after timeoutMs before the worker's own watchdog kills the CLI. Default 15000. */
  timeoutGraceMs?: number;
  /** Optional streaming hooks for live logs (stdout is the JSON answer; stderr has progress). */
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface TirionUsageTotals {
  input_tokens?: number | null;
  output_tokens?: number | null;
  reasoning_output_tokens?: number | null;
  cached_input_tokens?: number | null;
  cache_write_input_tokens?: number | null;
  estimated_usd_micros?: number | null;
  usd_origin?: string | null;
  priced_provider_calls?: number | null;
  provider_request_attempts?: number | null;
  failed_provider_requests?: number | null;
  [key: string]: unknown;
}

export interface TirionUsage {
  turn?: TirionUsageTotals;
  session?: TirionUsageTotals;
  pricing_status?: unknown[];
  session_incomplete?: { reason?: string; [key: string]: unknown };
  [key: string]: unknown;
}

/** Shape of the object Tirion 0.5.x writes for --format result-json (schema_version 1). */
export interface TirionResultJson {
  schema_version?: number;
  session_id?: string;
  outcome?: { status?: string; reason?: string; [key: string]: unknown };
  exit_code?: number;
  exit_classification?: string;
  turn_ids?: string[];
  final_text?: string;
  stop_reason?: string;
  tools?: { calls: number; successes: number; errors: number; denials: number };
  permissions?: { mode: string; auto_approved: number; denied: number };
  incomplete?: { reason?: string; had_tool_successes?: boolean; [key: string]: unknown };
  usage?: TirionUsage;
  error?: unknown;
  [key: string]: unknown;
}

export interface TirionUsageSummary {
  turn: TirionUsageTotals | null;
  session: TirionUsageTotals | null;
  estimatedUsd: number | null;
}

export interface TirionTaskResult {
  ok: boolean;
  outcome: TirionTaskOutcome;
  finalText: string;
  sessionId: string | null;
  usage: TirionUsage | null;
  usageSummary: TirionUsageSummary;
  /** Parsed result-json object exactly as Tirion printed it, or null if stdout was not JSON. */
  raw: TirionResultJson | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  exitClassification: string | null;
  retryable: boolean;
  resumable: boolean;
  error: string | null;
  durationMs: number;
  /** The exact argv and binary used, for logs/evidence. Contains no secrets. */
  args: string[];
  bin: string;
}

const USAGE_NUMBER_KEYS = [
  'input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'estimated_usd_micros',
  'usd_origin',
  'priced_provider_calls',
  'provider_request_attempts',
  'failed_provider_requests',
] as const;

function assertSafeValue(name: string, value: string): string {
  if (value.includes('\0') || value.includes('\n') || value.includes('\r')) {
    throw new Error(`tirionWorker: ${name} must not contain NUL or line breaks`);
  }
  return value;
}

/** Resolve and validate the prompt file; strips one leading "@" for convenience. */
export function resolvePromptFile(promptFile: string, cwd: string): string {
  const cleaned = promptFile.startsWith('@') ? promptFile.slice(1) : promptFile;
  if (!cleaned) throw new Error('tirionWorker: promptFile is empty');
  const abs = path.resolve(cwd, cleaned);
  if (!existsSync(abs)) throw new Error(`tirionWorker: prompt file not found: ${abs}`);
  if (!statSync(abs).isFile()) throw new Error(`tirionWorker: prompt path is not a file: ${abs}`);
  if (statSync(abs).size === 0) throw new Error(`tirionWorker: prompt file is empty: ${abs}`);
  return abs;
}

/** Build the full Tirion argument vector. Does not include the executable. */
export function buildTirionArgv(options: TirionTaskOptions): string[] {
  const cwd = assertSafeValue('cwd', path.resolve(options.cwd));
  const promptPath = resolvePromptFile(options.promptFile, cwd);
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error('tirionWorker: timeoutMs must be a positive number');
  }
  const timeoutSec = Math.max(1, Math.ceil(options.timeoutMs / 1000));

  const args: string[] = [
    '--prompt',
    `@${promptPath}`,
    '--format',
    options.format ?? 'result-json',
    '--prompt-permission-mode',
    options.permissionMode ?? 'fail-on-ask',
    '--timeout',
    String(timeoutSec),
    '--cd',
    cwd,
  ];

  if (options.quiet !== false) args.push('--quiet');
  if (options.sessionId) {
    args.push('--resume', assertSafeValue('sessionId', options.sessionId), '--no-resume-picker');
  }
  if (options.model) args.push('--build-base-model', assertSafeValue('model', options.model));
  if (options.providerConfig?.providerProfile) {
    args.push('--build-provider-profile', assertSafeValue('providerProfile', options.providerConfig.providerProfile));
  }
  if (options.access) args.push('--access', options.access);
  if (options.ephemeral) args.push('--ephemeral');
  if (options.extraArgs?.length) args.push(...options.extraArgs);

  return args;
}

/** Build the child environment. The key is placed here, never in argv. */
export function buildTirionEnv(
  options: TirionTaskOptions,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') env[key] = value;
  }

  // Keep CI runs deterministic and quiet on the network side effects we do not need.
  env.TIRION_DISABLE_TELEMETRY = env.TIRION_DISABLE_TELEMETRY ?? '1';
  env.TIRION_DISABLE_UPDATE_CHECK = env.TIRION_DISABLE_UPDATE_CHECK ?? '1';
  env.NO_COLOR = env.NO_COLOR ?? '1';

  const provider = options.providerConfig ?? {};
  if (provider.settingsPath) {
    env.TIRION_SETTINGS_PATH = path.resolve(options.cwd, provider.settingsPath);
  }
  if (provider.baseUrl) {
    // Documented env override for every Custom (openai_compatible) profile.
    env.OPENAI_COMPATIBLE_BASE_URL = provider.baseUrl;
  }
  if (provider.apiKey) {
    env[provider.apiKeyEnv ?? DEFAULT_KEY_ENV] = provider.apiKey;
  }
  if (provider.env) Object.assign(env, provider.env);
  if (options.env) Object.assign(env, options.env);

  return env;
}

/** Parse result-json from stdout, tolerating leading/trailing noise lines. */
export function parseResultJson(stdout: string): TirionResultJson | null {
  const text = stdout.trim();
  if (!text) return null;

  const candidates: string[] = [text];
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first > 0 && last > first) candidates.push(text.slice(first, last + 1));
  // If something printed a partial JSON-looking prefix, start at the schema marker.
  const schemaMarker = text.lastIndexOf('{"schema_version"');
  if (schemaMarker > 0) candidates.push(text.slice(schemaMarker, last + 1));
  if (!(first === 0 && last === text.length - 1)) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].startsWith('{') && lines[i].endsWith('}')) candidates.push(lines[i]);
    }
  }

  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as TirionResultJson;
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Pull "tirion: session sess_..." out of stderr; used when no result-json was emitted. */
export function extractSessionId(stderr: string): string | null {
  // Real ids are sess_ + hex, but accept any alphanumeric suffix so caller-chosen
  // ids (--session-id slugs) and test fixtures survive the fallback too.
  const lineMatch = stderr.match(/(?:^|\n)\s*tirion:\s*session\s+(sess_[0-9a-z]+)/i);
  if (lineMatch) return lineMatch[1];
  const bare = stderr.match(/\b(sess_[0-9a-z]{4,})\b/i);
  return bare ? bare[1] : null;
}

export interface TirionClassification {
  ok: boolean;
  outcome: TirionTaskOutcome;
  retryable: boolean;
}

/**
 * Map the process result to an outcome. The process exit code is authoritative
 * over the JSON's nested exit_code: exit 3 can carry a result object that says
 * exit_code 1 while the CLI itself returned 3.
 */
export function classifyTirionResult(input: {
  exitCode: number | null;
  signal: string | null;
  parsed: TirionResultJson | null;
  timedOut: boolean;
  spawnError?: { code?: string } | null;
}): TirionClassification {
  const { exitCode, signal, parsed, timedOut, spawnError } = input;

  if (spawnError) {
    return {
      ok: false,
      outcome: spawnError.code === 'ENOENT' ? 'binary_missing' : 'spawn_error',
      retryable: false,
    };
  }
  if (timedOut) return { ok: false, outcome: 'timeout', retryable: false };

  if (exitCode === 0) {
    if (!parsed) return { ok: false, outcome: 'parse_error', retryable: false };
    const status = parsed.outcome?.status;
    if (status && status !== 'completed') {
      return { ok: false, outcome: normalizeOutcomeStatus(status), retryable: false };
    }
    return { ok: true, outcome: 'completed', retryable: false };
  }

  if (exitCode === 75) return { ok: false, outcome: 'retryable', retryable: true };
  if (exitCode === 2) return { ok: false, outcome: 'usage_error', retryable: false };
  if (exitCode === 3) return { ok: false, outcome: 'not_found', retryable: false };
  if (exitCode === 130) return { ok: false, outcome: 'cancelled', retryable: false };
  if (exitCode === 143) return { ok: false, outcome: 'timeout', retryable: false };

  if (exitCode === 1) {
    const classification = parsed?.exit_classification;
    switch (classification) {
      case 'permission_fail':
        return { ok: false, outcome: 'permission_fail', retryable: false };
      case 'incomplete':
        return { ok: false, outcome: 'incomplete', retryable: false };
      case 'budget_cap':
        return { ok: false, outcome: 'budget_cap', retryable: false };
      case 'structured_output_invalid':
        return { ok: false, outcome: 'structured_output_invalid', retryable: false };
      case 'connection_lost':
        return { ok: false, outcome: 'retryable', retryable: true };
      case 'cancelled':
        return { ok: false, outcome: 'cancelled', retryable: false };
      case 'failure':
      case 'success':
      case undefined:
      default:
        break;
    }
    const status = parsed?.outcome?.status;
    if (status === 'incomplete') return { ok: false, outcome: 'incomplete', retryable: false };
    if (status === 'cancelled') return { ok: false, outcome: 'cancelled', retryable: false };
    return { ok: false, outcome: 'failed', retryable: false };
  }

  if (signal) return { ok: false, outcome: 'cancelled', retryable: false };
  return { ok: false, outcome: 'failed', retryable: false };
}

function normalizeOutcomeStatus(status: string): TirionTaskOutcome {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'incomplete':
      return 'incomplete';
    case 'cancelled':
      return 'cancelled';
    case 'failed':
      return 'failed';
    default:
      return 'failed';
  }
}

export function summarizeUsage(usage: TirionUsage | null | undefined): TirionUsageSummary {
  if (!usage) return { turn: null, session: null, estimatedUsd: null };
  const pick = (totals: TirionUsageTotals | undefined): TirionUsageTotals | null => {
    if (!totals) return null;
    const out: TirionUsageTotals = {};
    for (const key of USAGE_NUMBER_KEYS) {
      if (totals[key] !== undefined) out[key] = totals[key] as never;
    }
    return out;
  };
  const turn = pick(usage.turn);
  const session = pick(usage.session);
  const micros = session?.estimated_usd_micros ?? turn?.estimated_usd_micros ?? null;
  return {
    turn,
    session,
    estimatedUsd: typeof micros === 'number' ? micros / 1_000_000 : null,
  };
}

function buildError(
  classification: TirionClassification,
  parsed: TirionResultJson | null,
  stderr: string,
  exitCode: number | null,
  signal: string | null,
): string | null {
  if (classification.ok) return null;

  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const errorLine = [...lines].reverse().find((line) => /^error:/i.test(line));
  if (errorLine) return errorLine;

  const rawError = parsed?.error;
  if (typeof rawError === 'string' && rawError) return rawError;
  if (rawError && typeof rawError === 'object') {
    const message = (rawError as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  const reason = parsed?.incomplete?.reason;
  if (typeof reason === 'string' && reason) return reason;
  if (classification.outcome === 'parse_error') return 'tirion exited 0 but stdout was not valid result-json';
  if (signal) return `tirion was killed by ${signal}`;
  if (exitCode !== null) return `tirion exited with code ${exitCode} (${classification.outcome})`;
  return classification.outcome;
}

/**
 * Run one Tirion prompt non-interactively and return a normalized result.
 * Bad inputs (missing prompt file, bad timeout) throw before spawning; every
 * runtime failure (nonzero exit, timeout, unparseable output, missing binary)
 * resolves to a result object with ok=false.
 */
export async function runTirionTask(options: TirionTaskOptions): Promise<TirionTaskResult> {
  const started = Date.now();
  const args = buildTirionArgv(options);
  const env = buildTirionEnv(options);
  const cwd = path.resolve(options.cwd);
  const bin = options.bin ?? DEFAULT_TIRION_BIN;
  const graceMs = options.timeoutGraceMs ?? 15_000;

  return await new Promise<TirionTaskResult>((resolve) => {
    let child: ReturnType<typeof spawn> | undefined;
    let stdout = '';
    let stderr = '';
    let settled = false;
    let watchdogFired = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: TirionTaskResult) => {
      if (settled) return;
      settled = true;
      if (watchdog) clearTimeout(watchdog);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };

    const failSpawn = (error: unknown) => {
      const err = error as { code?: string; message?: string };
      const classification = classifyTirionResult({
        exitCode: null,
        signal: null,
        parsed: null,
        timedOut: false,
        spawnError: err,
      });
      finish({
        ok: false,
        outcome: classification.outcome,
        finalText: '',
        sessionId: options.sessionId ?? null,
        usage: null,
        usageSummary: summarizeUsage(null),
        raw: null,
        stdout,
        stderr,
        exitCode: null,
        signal: null,
        exitClassification: null,
        retryable: false,
        resumable: Boolean(options.sessionId),
        error: err?.message ?? String(error),
        durationMs: Date.now() - started,
        args,
        bin,
      });
    };

    try {
      child = spawn(bin, args, {
        cwd,
        env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      failSpawn(error);
      return;
    }

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
      options.onStdout?.(chunk);
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
      options.onStderr?.(chunk);
    });
    child.on('error', failSpawn);

    // Backstop only: Tirion normally honours --timeout and exits 143 by itself.
    watchdog = setTimeout(() => {
      watchdogFired = true;
      try {
        child?.kill('SIGTERM');
      } catch {
        // process already gone
      }
      killTimer = setTimeout(() => {
        try {
          child?.kill('SIGKILL');
        } catch {
          // process already gone
        }
      }, 5_000);
    }, options.timeoutMs + graceMs);

    child.on('close', (exitCode: number | null, signal: string | null) => {
      const parsed = parseResultJson(stdout);
      const classification = classifyTirionResult({
        exitCode,
        signal,
        parsed,
        timedOut: watchdogFired,
      });
      const sessionId = parsed?.session_id ?? extractSessionId(stderr) ?? options.sessionId ?? null;
      const finalText = typeof parsed?.final_text === 'string' ? parsed.final_text : '';
      const error = buildError(classification, parsed, stderr, exitCode, signal);

      finish({
        ok: classification.ok,
        outcome: classification.outcome,
        finalText,
        sessionId,
        usage: parsed?.usage ?? null,
        usageSummary: summarizeUsage(parsed?.usage),
        raw: parsed,
        stdout,
        stderr,
        exitCode,
        signal: signal ?? null,
        exitClassification: parsed?.exit_classification ?? null,
        retryable: classification.retryable,
        resumable: Boolean(sessionId) && !classification.ok,
        error,
        durationMs: Date.now() - started,
        args,
        bin,
      });
    });
  });
}

export default runTirionTask;
