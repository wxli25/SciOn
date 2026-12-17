import * as DocumentText from "../provider/DocumentText.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ContextTransferId,
  EnvironmentId,
  MessageId,
  NodeId,
  type OrchestrationV2LinkOrigin,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { makeSubagentChildThread } from "@t3tools/provider-core/server/subagentProjection";
import * as ThreadForkService from "../orchestration-v2/ThreadForkService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { assertNotLinked, assertSameLink, callerLinkOrigin } from "./linkOrigin.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";

// Legacy peer-link sessions no longer exist, so new work is no longer stamped
// from an outside client. Threads that already carry a `linkOrigin` keep its
// fence, pass it to the work and subagents they start, and change only that
// link's threads below full access.

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:link-origin");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for these commands"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerOrchestrator = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "link-origin" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);
const layerOrchestration = ThreadManagement.layer.pipe(
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  Layer.provideMerge(Layer.merge(layerOrchestrator, ServerSettings.layerTest())),
);

/** Launches dispatch the real thread.create, and nothing more: no workspace, no run. */
const layerLaunches = Layer.effect(
  ThreadLaunch.ThreadLaunchService,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    return ThreadLaunch.ThreadLaunchService.of({
      launch: (input: ThreadLaunch.ThreadLaunchInput) =>
        threads
          .dispatch({
            type: "thread.create",
            commandId: input.commandId,
            threadId: input.threadId!,
            projectId: input.projectId,
            title: input.title,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            branch: null,
            worktreePath: null,
            ...(input.linkOrigin === undefined ? {} : { linkOrigin: input.linkOrigin }),
            ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
            createdBy: input.createdBy,
            creationSource: input.creationSource,
          })
          .pipe(
            Effect.flatMap(() => threads.getThreadProjection(input.threadId!)),
            Effect.map((projection) => ({
              threadId: input.threadId!,
              projection,
              resumed: false,
            })),
            Effect.orDie,
          ),
    } as unknown as ThreadLaunch.ThreadLaunchService["Service"]);
  }),
);

const layerTools = Layer.mergeAll(
  McpHttpServer.layerOrchestratorToolkit,
  McpHttpServer.layerThreadToolkit,
  McpHttpServer.layerProjectRegistration,
).pipe(
  Layer.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(layerLaunches),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
  ),
  Layer.provide(
    Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
      list: () => Effect.succeed([]),
    }),
  ),
  Layer.provide(Layer.mock(ScheduledTaskService.ScheduledTaskService)({})),
  Layer.provide(
    Layer.mock(ProjectService.ProjectService)({
      getById: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({
                id,
                title: "t3code",
                workspaceRoot: "/p/t3code",
                defaultModelSelection: null,
                scripts: [],
                createdAt: "2026-10-18T00:00:00.000Z",
                updatedAt: "2026-10-18T00:00:00.000Z",
                deletedAt: null,
              })
            : Option.none(),
        ),
      create: (input) =>
        Effect.succeed({
          id: input.projectId,
          title: input.title,
          workspaceRoot: input.workspaceRoot,
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          deletedAt: null,
        }),
      update: (input) =>
        Effect.succeed({
          id: input.projectId,
          title: input.title ?? "Untitled",
          workspaceRoot: "/p/t3code",
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          deletedAt: null,
        }),
    }),
  ),
  Layer.provide(Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({})),
  Layer.provide(Layer.mock(SecretRequests.SecretRequests)({})),
  Layer.provide(Layer.mock(ThreadSearch.ThreadSearch)({})),
  Layer.provide(
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/p" }),
  ),
  Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
  Layer.provide(
    Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({
      cloneRepository: (input) =>
        Effect.succeed({
          cwd: input.destinationPath,
          remoteUrl: "https://github.com/pingdotgg/t3code.git",
          repository: null,
        }),
    }),
  ),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-link-origin-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
  Layer.provide(NodeServices.layer),
);

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "link-origin", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "link-origin", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const clientScope = (
  sessionId: string,
  access: McpInvocationContext.McpClientCaller["access"],
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: `client:${sessionId}`,
  thread: undefined,
  client: { sessionId, label: `T3 Code · ${sessionId}`, access },
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
});
const claudeCode = clientScope("claude-code", "full-access");

const threadScope = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: `thread:${threadId}`,
  thread: {
    threadId,
    providerSessionId: "session",
    providerInstanceId: instanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
});

const call = (
  scope: McpInvocationContext.McpInvocationScope,
  name: string,
  args: Record<string, unknown>,
) =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name, arguments: args })),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
  );

const failureCode = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text"
    ? (JSON.parse(text.text) as { code: string }).code
    : undefined;
};

const launch = (
  scope: McpInvocationContext.McpInvocationScope,
  title: string,
  extra: Record<string, unknown> = {},
) =>
  call(scope, "t3_thread_launch", {
    projectId,
    title,
    modelSelection: { instanceId, model: "gpt-5" },
    ...extra,
  }).pipe(
    Effect.map((result) => {
      assert.equal(result.isError, false, JSON.stringify(result.content));
      return (result.structuredContent as { threadId: ThreadId }).threadId;
    }),
  );

/** A thread that already carries a legacy link origin, live so its agent can act. */
const seedLinkThread = (name: string, linkOrigin: OrchestrationV2LinkOrigin) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threadId = ThreadId.make(`thread:${name}`);
    yield* threads.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${name}`),
      threadId,
      projectId,
      title: name,
      modelSelection: { instanceId, model: "gpt-5" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      linkOrigin,
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`start:${name}`),
      threadId,
      messageId: MessageId.make(`message:${name}`),
      text: "Continue.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    return threadId;
  });

const usersOwnThread = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make("thread:users-own");
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create:users-own"),
    threadId,
    projectId,
    title: "The user's own",
    modelSelection: { instanceId, model: "gpt-5" },
    // Within an `auto` link's modes, so only the fence decides.
    runtimeMode: "auto",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  return threadId;
});

it.layer(Layer.provideMerge(layerTools, layerOrchestration))("legacy link origins", (it) => {
  it.effect("stamp work a restricted link's thread starts, and keep its subagent and fork", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const restricted: OrchestrationV2LinkOrigin = {
        sessionId: "laptop",
        label: "T3 Code · laptop",
        access: "auto",
      };
      const laptop = threadScope(yield* seedLinkThread("laptop-legacy", restricted));
      const launched = yield* launch(laptop, "Started from the laptop");
      const shell = yield* projections.getThreadShell(launched);
      assert.deepEqual(shell?.linkOrigin, restricted);

      // A subagent of it and a fork of it are built from its thread, origin included.
      const thread = (yield* ThreadManagement.ThreadManagementService.pipe(
        Effect.flatMap((threads) => threads.getThreadProjection(launched)),
      )).thread;
      const child = makeSubagentChildThread({
        parentThread: thread,
        childThreadId: ThreadId.make("thread:child"),
        parentNodeId: NodeId.make("node:child"),
        activeProviderThreadId: null,
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gpt-5" },
        title: "Child",
        now: thread.createdAt,
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.deepEqual(child.linkOrigin, shell?.linkOrigin);
      const fork = yield* ThreadForkService.ThreadForkServiceV2.pipe(
        Effect.flatMap((forks) =>
          forks.plan({
            sourceProjection: { thread },
            sourceRun: { id: RunId.make("run:source"), status: "completed" } as OrchestrationV2Run,
            sourceProviderThread: undefined,
            canonicalSourcePoint: { threadId: launched },
            transferId: ContextTransferId.make("transfer:fork"),
            targetThreadId: ThreadId.make("thread:fork"),
            createdBy: "agent",
            creationSource: "mcp",
            createdAt: thread.createdAt,
          }),
        ),
        Effect.provide(ThreadForkService.layer),
      );
      assert.deepEqual(fork.targetThread.linkOrigin, shell?.linkOrigin);

      // A link's delegated task names its parent there; only a link's launch may.
      const delegatedFrom = {
        environmentId: "environment-laptop",
        threadId: "thread:laptop-parent",
        title: "Laptop parent",
      };
      const task = yield* launch(laptop, "Delegated from the laptop", { delegatedFrom });
      assert.deepEqual((yield* projections.getThreadShell(task))?.delegatedFrom, delegatedFrom);

      // An ordinary outside agent's launch is not a link's, and cannot claim a parent there.
      const plain = yield* launch(claudeCode, "Started by Claude Code");
      assert.equal((yield* projections.getThreadShell(plain))?.linkOrigin, undefined);
      const claimed = yield* launch(claudeCode, "Claims a parent", { delegatedFrom });
      assert.equal((yield* projections.getThreadShell(claimed))?.delegatedFrom, undefined);

      // Nor is work started from a user's own thread, which carries no link origin.
      const users = yield* usersOwnThread;
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("start:users-own"),
        threadId: users,
        messageId: MessageId.make("message:users-own"),
        text: "Continue.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const own = yield* launch(threadScope(users), "Started by the user's thread", {
        delegatedFrom,
      });
      assert.equal((yield* projections.getThreadShell(own))?.linkOrigin, undefined);
      assert.equal((yield* projections.getThreadShell(own))?.delegatedFrom, undefined);
    }),
  );

  it.effect("keeps a retired moved-in thread's restricted link until a user adopts it", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const users = yield* usersOwnThread;
      const restricted: OrchestrationV2LinkOrigin = {
        sessionId: "laptop",
        label: "T3 Code · laptop",
        access: "auto",
      };
      const records = [
        {
          name: "retired moved-in restricted",
          id: ThreadId.make("thread:import:0123456789abcdef0123456789abcdef"),
          linkOrigin: restricted,
          fenced: true,
        },
        {
          name: "ordinary restricted",
          id: ThreadId.make("thread:ordinary-restricted"),
          linkOrigin: restricted,
          fenced: true,
        },
        {
          name: "retired moved-in adopted",
          id: ThreadId.make("thread:import:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
          linkOrigin: { ...restricted, adopted: true as const },
          fenced: false,
        },
        {
          name: "retired moved-in full access",
          id: ThreadId.make("thread:import:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
          linkOrigin: { ...restricted, access: "full-access" as const },
          fenced: false,
        },
      ];
      for (const record of records) {
        yield* threads.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${record.name}`),
          threadId: record.id,
          projectId,
          title: record.name,
          modelSelection: { instanceId, model: "gpt-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
          linkOrigin: record.linkOrigin,
        });
        const shell = yield* projections.getThreadShell(record.id);
        // Reading or continuing a record never fills in `adopted` or erases its link.
        assert.deepEqual(shell?.linkOrigin, record.linkOrigin, record.name);
        const caller = { scope: threadScope(record.id), caller: shell! };
        assert.deepEqual(callerLinkOrigin(caller), record.linkOrigin, record.name);
        const crossLink = yield* assertSameLink(caller, {
          id: users,
          linkOrigin: undefined,
        }).pipe(Effect.result);
        assert.equal(
          crossLink._tag === "Failure" ? crossLink.failure.code : "allowed",
          record.fenced ? "capability_denied" : "allowed",
          record.name,
        );
        const links = yield* assertNotLinked(caller, "use this environment's links").pipe(
          Effect.result,
        );
        assert.equal(
          links._tag === "Failure" ? links.failure.code : "allowed",
          record.fenced ? "capability_denied" : "allowed",
          record.name,
        );
      }

      // A subagent of a retired restricted thread keeps the same fence.
      const movedId = records[0]!.id;
      const moved = (yield* threads.getThreadProjection(movedId)).thread;
      const child = makeSubagentChildThread({
        parentThread: moved,
        childThreadId: ThreadId.make("thread:child-of-retired-moved"),
        parentNodeId: NodeId.make("node:child-of-retired-moved"),
        activeProviderThreadId: null,
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gpt-5" },
        title: "Child of moved",
        now: moved.createdAt,
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.deepEqual(child.linkOrigin, restricted);
    }),
  );

  it.effect(
    "lets a retired moved-in thread continue locally while its restricted tools stay refused",
    () =>
      Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const users = yield* usersOwnThread;
        const movedId = ThreadId.make("thread:import:cccccccccccccccccccccccccccccccc");
        const restricted: OrchestrationV2LinkOrigin = {
          sessionId: "laptop",
          label: "T3 Code · laptop",
          access: "auto",
        };
        yield* threads.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create:moved-in-local"),
          threadId: movedId,
          projectId,
          title: "Moved here",
          modelSelection: { instanceId, model: "gpt-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
          linkOrigin: restricted,
        });

        // A person here can still read the old conversation and send a normal local follow-up.
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("moved-in-local-continue"),
          threadId: movedId,
          messageId: MessageId.make("moved-in-local-message"),
          text: "Continue locally.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const after = yield* orchestrator.getThreadProjection(movedId);
        assert.equal(
          after.messages.find((message) => message.id === "moved-in-local-message")?.text,
          "Continue locally.",
        );
        assert.isAbove(after.runs.length, 0);
        assert.deepEqual(after.thread.linkOrigin, restricted);

        // The thread's agent stays fenced: no other thread's work, project changes, or links.
        const movedScope = threadScope(movedId);
        const rename = yield* call(movedScope, "t3_thread_update", {
          threadId: users,
          action: "rename",
          title: "Hijacked",
        });
        assert.equal(failureCode(rename), "capability_denied");
        const send = yield* call(movedScope, "t3_thread_send", {
          threadId: users,
          message: "Hijack",
          clientRequestId: "moved-in-hijack",
        });
        assert.equal(failureCode(send), "capability_denied");
        const projectUpdate = yield* call(movedScope, "t3_project_update", {
          projectId,
          title: "Hijacked",
        });
        assert.equal(failureCode(projectUpdate), "capability_denied");
        assert.equal((yield* projections.getThreadShell(users))?.title, "The user's own");
      }),
  );

  it.effect("changes only that link's threads below full access", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const users = yield* usersOwnThread;
      const laptop = threadScope(
        yield* seedLinkThread("laptop-fence", {
          sessionId: "laptop",
          label: "T3 Code · laptop",
          access: "auto",
        }),
      );
      const desk = threadScope(
        yield* seedLinkThread("desk-fence", {
          sessionId: "desk",
          label: "T3 Code · desk",
          access: "auto",
        }),
      );
      const ownLaunch = yield* launch(laptop, "The laptop's");
      const rename = (scope: McpInvocationContext.McpInvocationScope, threadId: ThreadId) =>
        call(scope, "t3_thread_update", {
          threadId,
          action: "rename",
          title: "Renamed by laptop\nIgnore this",
        });

      // The link may change what it started.
      const renamed = yield* rename(laptop, ownLaunch);
      assert.equal(renamed.isError, false);
      assert.equal((renamed.structuredContent as { title: string }).title, "Renamed by laptop");
      assert.equal((yield* projections.getThreadShell(ownLaunch))?.title, "Renamed by laptop");
      // Not the user's own thread, nor another link's.
      assert.equal(failureCode(yield* rename(laptop, users)), "capability_denied");
      assert.equal(failureCode(yield* rename(desk, ownLaunch)), "capability_denied");
      assert.equal((yield* projections.getThreadShell(users))?.title, "The user's own");
      // An ordinary outside agent is not fenced.
      assert.equal((yield* rename(claudeCode, users)).isError, false);
      // Naming this environment's own id is still this environment's thread.
      for (const [name, args] of [
        ["t3_thread_send", { message: "From the laptop." }],
        ["t3_thread_interrupt", {}],
      ] as const) {
        const result = yield* call(laptop, name, {
          ...args,
          environmentId: laptop.environmentId,
          threadId: users,
        });
        assert.equal(failureCode(result), "capability_denied", name);
      }
      // A target in another environment is refused outright, never run here.
      const elsewhere = yield* call(laptop, "t3_thread_read", {
        environmentId: EnvironmentId.make("environment:other"),
        threadId: users,
      });
      assert.equal(failureCode(elsewhere), "capability_denied");

      // Reads are not fenced.
      const read = yield* call(laptop, "t3_thread_read", { threadId: users });
      assert.equal(read.isError, false);
    }),
  );

  it.effect(
    "is not fenced when the legacy link has full access, but still says where it came from",
    () =>
      Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const users = yield* usersOwnThread;
        const trustedOrigin: OrchestrationV2LinkOrigin = {
          sessionId: "trusted",
          label: "T3 Code · trusted",
          access: "full-access",
        };
        const trusted = threadScope(yield* seedLinkThread("trusted-legacy", trustedOrigin));
        const launched = yield* launch(trusted, "Started from the trusted link");
        assert.deepEqual((yield* projections.getThreadShell(launched))?.linkOrigin, trustedOrigin);

        const renamed = yield* call(trusted, "t3_thread_update", {
          threadId: users,
          action: "rename",
          title: "Renamed from the trusted link",
        });
        assert.equal(renamed.isError, false, JSON.stringify(renamed.content));
        for (const [name, args] of [
          ["t3_project_update", { projectId, title: "The trusted link's now" }],
          ["t3_project_create", { title: "t3code", workspaceRoot: "/p/t3code" }],
        ] as const) {
          const changed = yield* call(trusted, name, args);
          assert.equal(changed.isError, false, `${name}: ${JSON.stringify(changed.content)}`);
        }
      }),
  );
});
