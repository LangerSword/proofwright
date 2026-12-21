/**
 * Shared HTTP plumbing for the Night Proof gate clients.
 *
 * - bounded retries with exponential backoff for 429 / 5xx / transport failures
 * - Retry-After support (capped so an overnight shift never sleeps for an hour)
 * - per-request timeouts via AbortController
 * - injectable fetch + sleep so unit tests never touch the network or real time
 */

export type TransportFailureKind = 'timeout' | 'network';

/** Low-level failure from fetch (before any client-specific error mapping). */
export class TransportError extends Error {
  readonly kind: TransportFailureKind;

  constructor(kind: TransportFailureKind, message: string, options?: { cause?: unknown }) {
    super(message, options as ErrorOptions | undefined);
    this.name = 'TransportError';
    this.kind = kind;
  }
}

export interface RetryConfig {
  /** Number of retries AFTER the first attempt. */
  retries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export type RetryOverrides = Partial<RetryConfig>;

export const DEFAULT_RETRY: RetryConfig = { retries: 3, baseDelayMs: 500, maxDelayMs: 8000 };
export const DEFAULT_TIMEOUT_MS = 30_000;

export const defaultSleep = (ms: number): Promise<void> =>
  // Do NOT unref: the retry continuation depends on this timer, and a one-shot
  // CLI process must not exit while it is waiting to retry.
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export interface HttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  retry: RetryOverrides;
  /**
   * Set false for non-idempotent writes (e.g. posting a PR comment) so a 5xx
   * does not create the same comment twice.
   */
  retryable?: boolean;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
}

export interface HttpDeps {
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** Parses Retry-After (seconds or HTTP date) into milliseconds, or null. */
export function retryAfterMs(headers: Headers, nowMs: number = Date.now()): number | null {
  const raw = headers.get('retry-after');
  if (raw === null || raw.trim() === '') return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs);
  return null;
}

function isAbortLike(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const name = (err as { name?: unknown }).name;
  const code = (err as { code?: unknown }).code;
  return name === 'AbortError' || name === 'TimeoutError' || code === 'ABORT_ERR';
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function backoffMs(attempt: number, retry: RetryOverrides, retryAfter: number | null): number {
  const base = retry.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs;
  const max = retry.maxDelayMs ?? DEFAULT_RETRY.maxDelayMs;
  if (retryAfter !== null) return Math.min(max, Math.max(0, retryAfter));
  return Math.min(max, base * 2 ** attempt);
}

/**
 * Performs one HTTP request with timeout + retry policy.
 * Throws TransportError on timeout/network failure; HTTP statuses are returned
 * to the caller so each client can map them to its own typed errors.
 */
export async function httpRequest(req: HttpRequest, deps: HttpDeps): Promise<HttpResponse> {
  const retries = req.retryable === false ? 0 : Math.max(0, req.retry.retries ?? DEFAULT_RETRY.retries);

  let lastTransportError: TransportError | null = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, req.timeoutMs);

    try {
      const res = await deps.fetchImpl(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: controller.signal,
      });
      const text = await res.text();

      if (!res.ok && isRetryableStatus(res.status) && attempt < retries) {
        const wait = backoffMs(attempt, req.retry, retryAfterMs(res.headers));
        await deps.sleep(wait);
        continue;
      }

      return { status: res.status, ok: res.ok, headers: res.headers, text };
    } catch (err) {
      const kind: TransportFailureKind = timedOut || isAbortLike(err) ? 'timeout' : 'network';
      lastTransportError = new TransportError(
        kind,
        kind === 'timeout'
          ? `request timed out after ${req.timeoutMs} ms`
          : `network error: ${describeError(err)}`,
        { cause: err },
      );
      if (attempt < retries) {
        await deps.sleep(backoffMs(attempt, req.retry, null));
        continue;
      }
      throw lastTransportError;
    } finally {
      clearTimeout(timer);
    }
  }

  // Unreachable: the final iteration either returns, throws, or continues only
  // while attempt < retries.
  throw lastTransportError ?? new TransportError('network', 'request failed without a response');
}
