// Loopback OpenAI-compatible proxy used by the Author worker.
//
// Why this exists: the Nous endpoint rejects a transcript in which an assistant tool call is not
// followed by its result (HTTP 400: "an assistant message with 'tool_calls' must be followed by
// tool messages responding to each 'tool_call_id'" on /chat/completions, or the Responses-API
// equivalent for `function_call` items without a `function_call_output`). The headless Tirion CLI
// can end a turn without recording a result for every call (e.g. a parallel call or an errored
// tool), which kills the whole author session. The proxy sits between Tirion and the real endpoint
// and, before forwarding, inserts a failed-tool result for each dangling call id. It handles both
// request shapes: /chat/completions (`messages`) and /responses (`input` items). Every repair and
// every non-2xx response is appended to .proofwright/llm-proxy.log.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { appendFileSync } from "node:fs";

export interface ChatMessage {
  role?: string;
  content?: unknown;
  tool_calls?: { id?: string; type?: string; function?: { name?: string; arguments?: string } }[];
  tool_call_id?: string;
  [key: string]: unknown;
}

export interface ResponseItem {
  type?: string;
  call_id?: string;
  id?: string;
  [key: string]: unknown;
}

/**
 * Return a copy of `messages` (chat-completions shape) where every assistant `tool_calls` entry is
 * followed by a tool message carrying the same `tool_call_id` before the next non-tool message.
 * Pure; exported for tests. `fixed` lists the ids this call repaired.
 */
export function repairToolCalls(messages: readonly ChatMessage[]): { messages: ChatMessage[]; fixed: string[] } {
  const fixed: string[] = [];
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    out.push(message);
    const calls = message.role === "assistant" && Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (calls.length === 0) continue;
    const answered = new Set<string>();
    let j = i + 1;
    while (j < messages.length && messages[j]!.role === "tool") {
      const id = messages[j]!.tool_call_id;
      if (typeof id === "string") answered.add(id);
      out.push(messages[j]!);
      j++;
    }
    for (const call of calls) {
      const id = call.id;
      if (typeof id !== "string" || id === "" || answered.has(id)) continue;
      out.push({
        role: "tool",
        tool_call_id: id,
        content: JSON.stringify({ error: "tool call did not complete; treat as failed and continue" })
      });
      fixed.push(id);
    }
    i = j - 1;
  }
  return { messages: out, fixed };
}

/**
 * Responses-API shape: `input` is an array of items; a `function_call` item must be followed by a
 * `function_call_output` with the same `call_id` before the next non-output item. Pure; exported
 * for tests.
 */
export function repairResponseInput(input: readonly ResponseItem[]): { input: ResponseItem[]; fixed: string[] } {
  const fixed: string[] = [];
  const out: ResponseItem[] = [];
  let i = 0;
  while (i < input.length) {
    const item = input[i]!;
    const isCall = item.type === "function_call" || item.type === "custom_tool_call";
    if (!isCall) {
      out.push(item);
      i++;
      continue;
    }
    // The Responses API emits a run of consecutive call items followed by a run of their outputs,
    // but this endpoint's translator only accepts a tool call followed immediately by its own
    // output (a run of two calls and then two outputs is rejected: "every tool call in a parallel
    // group must be answered"). Interleave the pairs here.
    const calls: ResponseItem[] = [];
    while (i < input.length && (input[i]!.type === "function_call" || input[i]!.type === "custom_tool_call")) {
      calls.push(input[i]!);
      i++;
    }
    const outputs = new Map<string, ResponseItem>();
    const leftovers: ResponseItem[] = [];
    while (
      i < input.length &&
      (input[i]!.type === "function_call_output" || input[i]!.type === "custom_tool_call_output")
    ) {
      const id = input[i]!.call_id;
      if (typeof id === "string" && !outputs.has(id)) outputs.set(id, input[i]!);
      else leftovers.push(input[i]!);
      i++;
    }
    for (const call of calls) {
      out.push(call);
      const callId = call.call_id;
      const existing = typeof callId === "string" ? outputs.get(callId) : undefined;
      if (existing !== undefined) {
        out.push(existing);
        outputs.delete(callId!);
      } else if (typeof callId === "string" && callId !== "") {
        out.push({
          type: call.type === "custom_tool_call" ? "custom_tool_call_output" : "function_call_output",
          call_id: callId,
          output:
            call.type === "custom_tool_call"
              ? JSON.stringify({ error: "tool call did not complete; treat as failed and continue" })
              : JSON.stringify({ error: "tool call did not complete; treat as failed and continue" })
        });
        fixed.push(callId);
      }
    }
    for (const leftover of outputs.values()) out.push(leftover);
    for (const leftover of leftovers) out.push(leftover);
  }
  return { input: out, fixed };
}

export interface LlmProxy {
  /** base URL Tirion should use instead of the real endpoint. */
  url: string;
  /** total dangling tool call ids repaired so far. */
  repaired(): number;
  close(): Promise<void>;
}

/** Apply the right repair to a parsed request body. Returns the (possibly new) body and fixed ids. */
export function repairRequestBody(parsed: unknown): { body: unknown; fixed: string[]; changed: boolean } {
  if (parsed === null || typeof parsed !== "object") return { body: parsed, fixed: [], changed: false };
  const record = parsed as { messages?: unknown; input?: unknown };
  if (Array.isArray(record.messages)) {
    const { messages, fixed } = repairToolCalls(record.messages as ChatMessage[]);
    const changed = fixed.length > 0;
    return { body: changed ? { ...record, messages } : parsed, fixed, changed };
  }
  if (Array.isArray(record.input)) {
    const { input, fixed } = repairResponseInput(record.input as ResponseItem[]);
    const changed = JSON.stringify(input) !== JSON.stringify(record.input);
    return { body: changed ? { ...record, input } : parsed, fixed, changed };
  }
  return { body: parsed, fixed: [], changed: false };
}

export async function startLlmProxy(options: {
  targetBaseUrl: string;
  apiKey: string;
  logPath: string;
}): Promise<LlmProxy> {
  const target = options.targetBaseUrl.replace(/\/+$/, "");
  const transport = target.startsWith("https:") ? httpsRequest : httpRequest;
  const partLog = options.logPath.includes("llm-proxy");
  let repaired = 0;

  const log = (line: string): void => {
    try {
      appendFileSync(options.logPath, `${new Date().toISOString()} ${line}\n`);
    } catch {
      /* logging must never break the request path */
    }
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      let body = raw;
      let fixedCount = 0;
      try {
        const parsed = JSON.parse(raw.toString("utf8")) as unknown;
        if (req.url === "/responses" && partLog) {
          const items = (parsed as { input?: ResponseItem[] }).input;
          if (Array.isArray(items)) {
            log(
              "in " +
                JSON.stringify(
                  items.map((it) => [it.type ?? it.role ?? "?", it.id ?? it.call_id ?? "", it.call_id ?? "", Array.isArray(it.tool_calls) ? it.tool_calls.length : 0])
                )
            );
          }
        }
        const { body: next, fixed, changed } = repairRequestBody(parsed);
        if (changed) {
          fixedCount = fixed.length;
          repaired += fixed.length;
          body = Buffer.from(JSON.stringify(next), "utf8");
          log(`repaired transcript (${fixed.length} dangling call id(s): ${fixed.join(",") || "none"}, reordered=${String(fixed.length === 0)})`);
        }
      } catch {
        /* not JSON: forward untouched */
      }

      const headers: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;
        const key = k.toLowerCase();
        if (key === "host" || key === "content-length" || key === "connection" || key === "accept-encoding") continue;
        headers[k] = Array.isArray(v) ? v.join(", ") : v;
      }
      if (headers["authorization"] === undefined) headers["authorization"] = `Bearer ${options.apiKey}`;
      headers["content-length"] = body.length;

      const path = req.url ?? "/";
      const upstream = transport(
        target + path,
        { method: req.method ?? "POST", headers },
        (up) => {
          const status = up.statusCode ?? 502;
          res.writeHead(status, up.headers);
          if (status >= 400) {
            const errChunks: Buffer[] = [];
            up.on("data", (c: Buffer) => {
              errChunks.push(c);
              res.write(c);
            });
            up.on("end", () => {
              log(`${req.method} ${path} -> ${status}${fixedCount > 0 ? ` (fixed ${fixedCount})` : ""} body=${Buffer.concat(errChunks).toString("utf8").slice(0, 400)}`);
              res.end();
            });
            return;
          }
          up.pipe(res);
          up.on("end", () => log(`${req.method} ${path} -> ${status}${fixedCount > 0 ? ` (fixed ${fixedCount})` : ""}`));
        }
      );
      upstream.on("error", (error) => {
        log(`upstream error: ${String(error)}`);
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `llm proxy upstream error: ${String(error)}` } }));
      });
      upstream.end(body);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("llm proxy: no port");
  const url = `http://127.0.0.1:${address.port}`;
  log(`listening on ${url} -> ${target}`);
  return {
    url,
    repaired: () => repaired,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      })
  };
}
