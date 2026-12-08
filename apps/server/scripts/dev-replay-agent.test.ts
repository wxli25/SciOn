// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

import { describe, expect, it } from "@effect/vitest";

import { parseDirection, parseReplayTurns, SCENARIOS, streamChunks } from "./dev-replay-agent.ts";

interface AgentMessage {
  readonly id?: number;
  readonly method?: string;
  readonly params?: {
    readonly update?: {
      readonly sessionUpdate?: string;
      readonly toolCallId?: string;
      readonly status?: string;
      readonly rawInput?: { readonly path?: string };
      readonly rawOutput?: unknown;
      readonly content?: { readonly text?: string };
    };
  };
  readonly result?: { readonly sessionId?: string; readonly stopReason?: string };
  readonly error?: { readonly code?: number };
}

/**
 * Runs the agent over stdio and returns every message it sent until each request is answered.
 * Permission requests get `permissionResult`.
 */
async function talkToAgent(
  requests: ReadonlyArray<(sessionId: string) => object>,
  permissionResult: object = { outcome: { outcome: "selected", optionId: "allow-once" } },
) {
  const agent = NodeChildProcess.spawn(
    process.execPath,
    [NodeURL.fileURLToPath(new URL("./dev-replay-agent.ts", import.meta.url))],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = NodeReadline.createInterface({ input: agent.stdout })[Symbol.asyncIterator]();
  const received: Array<AgentMessage> = [];
  let sessionId = "";
  try {
    for (const [index, request] of requests.entries()) {
      agent.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: index + 1, ...request(sessionId) })}\n`,
      );
      for (;;) {
        const message = JSON.parse((await lines.next()).value as string) as AgentMessage;
        received.push(message);
        if (message.method === "session/request_permission") {
          const answer = { jsonrpc: "2.0", id: message.id, result: permissionResult };
          agent.stdin.write(`${JSON.stringify(answer)}\n`);
        }
        if (message.id !== index + 1 || message.method !== undefined) continue;
        sessionId = message.result?.sessionId ?? sessionId;
        break;
      }
    }
  } finally {
    agent.kill();
  }
  return { sessionId, received };
}

describe("dev replay agent", () => {
  it("keeps sessions and tool ids unique across processes and reloads", async () => {
    const prompt = (sessionId: string) => ({ method: "session/prompt", params: { sessionId } });
    const selectTodoList = (sessionId: string) => ({
      method: "session/set_model",
      params: { sessionId, modelId: "todo-list" },
    });
    const run = () =>
      talkToAgent([
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        selectTodoList,
        prompt,
        prompt,
      ]);
    const [first, second] = await Promise.all([run(), run()]);
    expect(first.sessionId).not.toBe(second.sessionId);
    // A server restart loads the same session in a new agent process.
    const reloaded = await talkToAgent([
      () => ({ method: "session/load", params: { sessionId: first.sessionId, cwd: "/tmp" } }),
      () => selectTodoList(first.sessionId),
      () => prompt(first.sessionId),
    ]);
    const toolCallIds = [...first.received, ...reloaded.received].flatMap((message) =>
      message.params?.update?.toolCallId === undefined ? [] : [message.params.update.toolCallId],
    );
    expect(new Set(toolCallIds).size).toBe(6);
  });

  it.each(SCENARIOS)("$id plays a turn without session setup frames", ({ file }) => {
    const turns = parseReplayTurns(NodeFS.readFileSync(new URL(file, import.meta.url), "utf8"));
    expect(turns.length).toBeGreaterThan(0);
    const updates = turns.flatMap((turn) =>
      turn.frames.flatMap(({ frame }) =>
        frame.method === "session/update"
          ? [(frame.params as { update: { sessionUpdate: string } }).update.sessionUpdate]
          : [],
      ),
    );
    expect(updates).toContain("agent_message_chunk");
    expect(updates).not.toContain("available_commands_update");
  });

  it("keeps permission requests and the recorded stop reason in order", () => {
    const turns = parseReplayTurns(
      NodeFS.readFileSync(new URL(SCENARIOS[0].file, import.meta.url), "utf8"),
    );
    const methods = turns[0]!.frames.map(({ frame }) => frame.method);
    expect(methods).toContain("session/request_permission");
    expect(turns[0]!.stopReason).toBe("end_turn");
  });

  it("inserts a workspace path with dollar sequences literally", async () => {
    const { received } = await talkToAgent([
      () => ({ method: "session/new", params: { cwd: "/tmp/scout$&dir" } }),
      (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
    ]);
    const paths = received.flatMap((message) => message.params?.update?.rawInput?.path ?? []);
    expect(paths[0]).toBe("/tmp/scout$&dir/package.json");
  });

  it("rejects an unknown scenario instead of playing another one", async () => {
    const { received } = await talkToAgent([
      () => ({ method: "session/new", params: { cwd: "/tmp" } }),
      (sessionId) => ({ method: "session/set_model", params: { sessionId, modelId: "typo" } }),
    ]);
    expect(received.at(-1)?.error?.code).toBe(-32602);
  });

  it("ends the turn with a failed tool call when the user rejects an approval", async () => {
    const { received } = await talkToAgent(
      [
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
      ],
      { outcome: { outcome: "selected", optionId: "reject-once" } },
    );
    const updates = received.flatMap((message) =>
      message.params?.update === undefined ? [] : [message.params.update],
    );
    expect(updates.at(-1)).toMatchObject({ sessionUpdate: "tool_call_update", status: "failed" });
    expect(updates.some((update) => update.toolCallId?.endsWith("showcase-test"))).toBe(false);
    expect(received.at(-1)?.result?.stopReason).toBe("end_turn");
  });

  it("ends the turn as cancelled when the client cancels an open approval", async () => {
    const { received } = await talkToAgent(
      [
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
      ],
      { outcome: { outcome: "cancelled" } },
    );
    const requestIndex = received.findIndex(
      (message) => message.method === "session/request_permission",
    );
    expect(received.slice(requestIndex + 1).some((message) => message.method !== undefined)).toBe(
      false,
    );
    expect(received.at(-1)?.result?.stopReason).toBe("cancelled");
  });

  it("leaves frames after a prompt's response out of that turn", () => {
    const update = (text: string) => ({
      type: "emit_inbound",
      frame: {
        kind: "notification",
        method: "session/update",
        params: {
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
        },
      },
    });
    const transcript = [
      { type: "expect_outbound", frame: { kind: "request", method: "session/prompt" } },
      update("root"),
      { type: "emit_inbound", frame: { kind: "response", method: "session/prompt", result: {} } },
      update("background"),
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    const turns = parseReplayTurns(transcript);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.frames).toHaveLength(1);
  });

  it("reads what a prompt asks for from its last such line", () => {
    const prompt = (text: string) => [{ type: "resource" }, { type: "text", text }];
    expect(
      parseDirection(prompt('Background\ncall first {}\ncall save_table {"title":"A b"}\n')),
    ).toEqual({ tool: "save_table", args: { title: "A b" } });
    expect(parseDirection(prompt("Please call save_table {}"))).toBeUndefined();
    expect(parseDirection(prompt("call save_table {broken}"))).toBeUndefined();
    expect(parseDirection(undefined)).toBeUndefined();
    // An answer is given as a JSON string, so it can span lines and hold any link.
    expect(
      parseDirection(prompt('call first {}\nsay "Saved [a b](<D:/x y/a b.md>)\\nDone."')),
    ).toEqual({ say: "Saved [a b](<D:/x y/a b.md>)\nDone." });
    expect(parseDirection(prompt("say hello"))).toBeUndefined();
  });

  it("calls the server tool a prompt names as the session's thread and reports the answer", async () => {
    const calls: Array<{ method: string; authorization: string | undefined; params: unknown }> = [];
    const server = NodeHttp.createServer((request, response) => {
      const chunks: Array<Buffer> = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        if (request.method === "DELETE") {
          calls.push({
            method: "DELETE",
            authorization: request.headers.authorization,
            params: null,
          });
          return response.end();
        }
        const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id?: number;
          method: string;
          params?: { name?: string };
        };
        calls.push({
          method: message.method,
          authorization: request.headers.authorization,
          params: message.params,
        });
        if (message.id === undefined) return response.writeHead(202).end();
        const result =
          message.method === "initialize"
            ? { protocolVersion: "2025-06-18", capabilities: {} }
            : {
                isError: message.params?.name === "refuse",
                content: [{ type: "text", text: `ran ${message.params?.name}` }],
              };
        // The real endpoint answers a tool call as an event stream.
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "mcp-session-id": "tools-1",
        });
        response.end(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n\n`,
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const prompt = (text: string) => (sessionId: string) => ({
      method: "session/prompt",
      params: { sessionId, prompt: [{ type: "text", text }] },
    });
    try {
      const { received } = await talkToAgent([
        () => ({
          method: "session/new",
          params: {
            cwd: "/tmp",
            mcpServers: [
              {
                name: "t3-code",
                command: "node",
                args: [],
                env: [
                  { name: "T3_ACP_MCP_ENDPOINT", value: `http://127.0.0.1:${port}/mcp` },
                  { name: "T3_ACP_MCP_AUTHORIZATION", value: "Bearer thread-token" },
                ],
              },
            ],
          },
        }),
        (sessionId) => ({
          method: "session/set_model",
          params: { sessionId, modelId: "tool-call" },
        }),
        prompt('call save_table {"title":"A b"}'),
        prompt("call refuse {}"),
        prompt("no call here"),
        prompt('say "Saved [notes](outputs/notes.md)."'),
      ]);
      expect(calls.map((call) => call.method)).toEqual([
        "initialize",
        "notifications/initialized",
        "tools/call",
        "DELETE",
        "initialize",
        "notifications/initialized",
        "tools/call",
        "DELETE",
      ]);
      expect(new Set(calls.map((call) => call.authorization))).toEqual(
        new Set(["Bearer thread-token"]),
      );
      expect(calls[2]!.params).toEqual({ name: "save_table", arguments: { title: "A b" } });
      const updates = received.flatMap((message) =>
        message.params?.update === undefined ? [] : [message.params.update],
      );
      expect(
        updates.flatMap((update) =>
          update.sessionUpdate === "tool_call_update" ? [update.status] : [],
        ),
      ).toEqual(["completed", "failed"]);
      // Reported as a call to the server's tools, with the result the server gave.
      expect(updates.find((update) => update.sessionUpdate === "tool_call")).toMatchObject({
        _meta: { is_mcp_tool_call: true },
        rawInput: { server: "t3-code", tool: "save_table", arguments: { title: "A b" } },
      });
      expect(
        updates.find((update) => update.sessionUpdate === "tool_call_update")?.rawOutput,
      ).toEqual({
        result: { isError: false, content: [{ type: "text", text: "ran save_table" }] },
      });
      expect(
        updates.flatMap((update) =>
          update.sessionUpdate === "agent_message_chunk" ? [update.content?.text] : [],
        ),
      ).toEqual([
        "save_table answered:\n\nran save_table",
        "refuse refused:\n\nran refuse",
        "Write: call <tool> <JSON arguments>, or: say <JSON string>",
        "Saved [notes](outputs/notes.md).",
      ]);
    } finally {
      server.close();
    }
  });

  it("streams text in chunks that rebuild the original", () => {
    const text = "One two three four five\n\n```ts\nx\n```";
    const chunks = streamChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(text);
  });
});
