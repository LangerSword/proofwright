import { describe, expect, it } from "vitest";
import { repairRequestBody, repairResponseInput, repairToolCalls, type ChatMessage } from "../src/workers/llm-proxy.ts";

describe("llm proxy transcript repair", () => {
  it("leaves a valid transcript untouched", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "a", type: "function", function: { name: "bash", arguments: "{}" } }]
      },
      { role: "tool", tool_call_id: "a", content: '{"output":"ok"}' },
      { role: "assistant", content: "done" }
    ];
    const { messages: out, fixed } = repairToolCalls(messages);
    expect(fixed).toEqual([]);
    expect(out).toEqual(messages);
  });

  it("inserts a failed-tool result for the missing id of a parallel tool call", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "a", type: "function", function: { name: "read", arguments: "{}" } },
          { id: "b", type: "function", function: { name: "bash", arguments: "{}" } }
        ]
      },
      { role: "tool", tool_call_id: "a", content: '{"output":"x"}' },
      { role: "assistant", content: "next" }
    ];
    const { messages: out, fixed } = repairToolCalls(messages);
    expect(fixed).toEqual(["b"]);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "assistant"]);
    expect(out[3]!.tool_call_id).toBe("b");
    expect(String(out[3]!.content)).toContain("did not complete");
  });

  it("repairs Responses-API runs of parallel calls followed by their outputs", () => {
    const input = [
      { type: "message", role: "user", content: "go" },
      { type: "function_call", call_id: "c1", id: "c1", name: "read" },
      { type: "function_call", call_id: "c2", id: "c2", name: "bash" },
      { type: "function_call_output", call_id: "c1", output: "ok" }
    ];
    const { input: out, fixed } = repairResponseInput(input);
    expect(fixed).toEqual(["c2"]);
    // Endpoint only accepts call→output interleaved, so the pairs are re-ordered and c2's missing
    // output is synthesised right after c2.
    expect(out.map((x) => x.type)).toEqual(["message", "function_call", "function_call_output", "function_call", "function_call_output"]);
    expect(out[2]).toMatchObject({ call_id: "c1" });
    expect(out[3]).toMatchObject({ call_id: "c2" });
    expect(out[4]).toMatchObject({ type: "function_call_output", call_id: "c2" });
    const clean = repairResponseInput(out);
    expect(clean.fixed).toEqual([]);
    expect(clean.input).toEqual(out);
  });

  it("reports changed=true when two complete parallel calls+outputs only need re-ordering", () => {
    const input = [
      { type: "function_call", call_id: "c1" },
      { type: "function_call", call_id: "c2" },
      { type: "function_call_output", call_id: "c1", output: "a" },
      { type: "function_call_output", call_id: "c2", output: "b" }
    ];
    const { input: out, fixed } = repairResponseInput(input);
    expect(fixed).toEqual([]);
    expect(out.map((x) => x.type)).toEqual(["function_call", "function_call_output", "function_call", "function_call_output"]);
    expect(repairRequestBody({ input }).changed).toBe(true);
    expect(repairRequestBody({ input: out }).changed).toBe(false);
  });
});
