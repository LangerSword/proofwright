import { vi } from 'vitest';

export interface CapturedCall {
  url: URL;
  init: RequestInit;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  rawBody: string | undefined;
}

export type FetchHandler = (call: CapturedCall, index: number) => Response | Promise<Response>;

/**
 * Replaces globalThis.fetch with a recorder. Handler receives the parsed URL,
 * lower-cased headers, and JSON-parsed body. Restored by vitest's unstubGlobals.
 */
export function stubFetch(handler: FetchHandler): { calls: CapturedCall[]; fetchMock: ReturnType<typeof vi.fn> } {
  const calls: CapturedCall[] = [];
  const fetchMock = vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    const rawHeaders = (init.headers ?? {}) as Record<string, string>;
    for (const [key, value] of Object.entries(rawHeaders)) headers[key.toLowerCase()] = String(value);
    let body: unknown;
    let rawBody: string | undefined;
    if (typeof init.body === 'string') {
      rawBody = init.body;
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: CapturedCall = {
      url,
      init,
      method: String(init.method ?? 'GET').toUpperCase(),
      headers,
      body,
      rawBody,
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

export function textResponse(text: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(text, { status: init.status ?? 200, headers: init.headers ?? {} });
}

export function sleepRecorder(): { sleep: (ms: number) => Promise<void>; delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    sleep: async (ms: number) => {
      delays.push(ms);
    },
  };
}

export const SHA = '0123456789abcdef0123456789abcdef01234567';
export const SHA2 = 'fedcba9876543210fedcba9876543210fedcba98';
