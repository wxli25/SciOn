import * as NodeSqlite from "node:sqlite";
import { CommandId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { T3_HOME } from "../e2e.config.ts";
import { startSecondServer } from "./second-server.ts";
import { prepareHome } from "./start-app.ts";
import { rpcClient, runPromise, test, uuid, WEB } from "./t3.ts";

test(
  "Subject conversations survive server restart, concurrent opens and an interrupted launch",
  WEB,
  async ({ app }) => {
    const { home, dbPath } = await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectory({ directory: T3_HOME, prefix: "restart-" });
        return { home, dbPath: path.join(home, "userdata", "statev2.sqlite") };
      }),
    );
    await runPromise(prepareHome(home));
    const origin = app.baseUrl!;
    const modelSelection = { instanceId: ProviderInstanceId.make("devReplay"), model: "default" };
    const server = startSecondServer(origin, home);
    const setup = async () => {
      const { host } = await server.ready;
      return runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, host);
          const { providers } = yield* client["server.getConfig"]({});
          expect(providers.map((provider) => provider.instanceId).sort()).toEqual([
            "claudeAgent",
            "codex",
            "devReplay",
          ]);
          const alpha = yield* client["projects.createNew"]({ name: "Alpha", plainFolder: true });
          const beta = yield* client["projects.createNew"]({ name: "Beta", plainFolder: true });
          const pending = yield* client["projects.createNew"]({
            name: "Pending",
            plainFolder: true,
          });
          const first = yield* client["orchestration.launchThread"]({
            commandId: CommandId.make(yield* uuid),
            projectId: alpha.projectId,
            title: "Original",
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            modelSelection,
            initialMessage: { text: "Alpha before restart", attachments: [] },
          });
          const open = (projectId: typeof alpha.projectId) =>
            client["projects.openSubject"]({ projectId, preferredModel: modelSelection });
          expect((yield* open(alpha.projectId)).threadId).toBe(first.threadId);
          // A saved default from an older installation must not strand new subjects.
          yield* client["server.updateSettings"]({
            patch: {
              defaultModelSelection: {
                instanceId: ProviderInstanceId.make("cursor"),
                model: "old-model",
              },
            },
          });
          const simultaneous = yield* Effect.all(
            Array.from({ length: 5 }, () => open(beta.projectId)),
            { concurrency: "unbounded" },
          );
          expect(new Set(simultaneous.map((entry) => entry.threadId)).size).toBe(1);
          const betaHistory = yield* client["orchestration.getThreadProjection"]({
            threadId: simultaneous[0]!.threadId,
          });
          expect(betaHistory.thread.modelSelection).toEqual(modelSelection);
          return {
            alpha,
            beta,
            pending,
            alphaThread: first.threadId,
            betaThread: simultaneous[0]!.threadId,
          };
        }).pipe(Effect.scoped),
      );
    };
    const state = await setup().finally(() => server.stop());
    const reserved = ThreadId.make(await runPromise(uuid));
    {
      // Checkpoint the stopped server's WAL before writing the crash-boundary binding directly.
      using checkpoint = new NodeSqlite.DatabaseSync(dbPath);
      const result = checkpoint.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
      expect(result?.busy).toBe(0);
      expect(result?.checkpointed).toBe(result?.log);
    }
    {
      // At this exact crash boundary the binding is on disk and the orchestrator has no receipt yet.
      using db = new NodeSqlite.DatabaseSync(dbPath);
      db.prepare("INSERT INTO research_subjects(project_id, main_thread_id) VALUES (?, ?)").run(
        state.pending.projectId,
        reserved,
      );
    }
    const restarted = startSecondServer(origin, home);
    try {
      const { host } = await restarted.ready;
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, host);
          const open = (projectId: typeof state.alpha.projectId) =>
            client["projects.openSubject"]({ projectId, preferredModel: modelSelection });
          expect((yield* open(state.alpha.projectId)).threadId).toBe(state.alphaThread);
          expect((yield* open(state.beta.projectId)).threadId).toBe(state.betaThread);
          const history = yield* client["orchestration.getThreadProjection"]({
            threadId: state.alphaThread,
          });
          expect(
            history.messages.filter(
              (message) => message.role === "user" && message.text === "Alpha before restart",
            ),
          ).toHaveLength(1);
          expect((yield* open(state.pending.projectId)).threadId).toBe(reserved);
          expect((yield* open(state.pending.projectId)).threadId).toBe(reserved);
        }).pipe(Effect.scoped),
      );
    } finally {
      await restarted.stop();
    }
    // Reopening the same profile outside development must not start its saved replay agent.
    const production = startSecondServer(undefined, home);
    try {
      const { host } = await production.ready;
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, host);
          const { providers } = yield* client["server.getConfig"]({});
          expect(providers.map((provider) => provider.instanceId).sort()).toEqual([
            "claudeAgent",
            "codex",
          ]);
          const reopened = yield* client["projects.openSubject"]({
            projectId: state.alpha.projectId,
            preferredModel: null,
          });
          expect(reopened.threadId).toBe(state.alphaThread);
        }).pipe(Effect.scoped),
      );
    } finally {
      await production.stop();
    }
    using db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    for (const project of [state.alpha, state.beta, state.pending]) {
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM orchestration_v2_projection_threads WHERE project_id = ?",
          )
          .get(project.projectId)?.count,
      ).toBe(1);
    }
  },
);
