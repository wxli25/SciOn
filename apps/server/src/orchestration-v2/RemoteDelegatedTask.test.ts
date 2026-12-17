import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";

import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

// A delegated task whose child ran in a linked environment was recorded on its
// parent without a child thread here. Linked environments were removed: new
// remote delegation commands are refused, and old rows stay readable and
// settle without being restarted or run here.

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const remoteDriver = ProviderDriverKind.make("remote");
const modelSelection = { instanceId, model: "gpt-5.4" };
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for delegated task records"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "remote-delegated-task" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
).pipe(
  Layer.provide(
    Layer.mock(ProviderContinuationRequests.ProviderContinuationRequests)({
      offer: () => Effect.void,
      take: Effect.never,
    }),
  ),
);

/** A parent thread whose run is live, as when its agent calls delegate_task. */
const seedLiveParent = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make(`thread:${name}`);
    const runId = RunId.make(`run:${name}`);
    const rootNodeId = NodeId.make(`node:${name}:root`);
    const providerThreadId = ProviderThreadId.make(`provider-thread:${name}`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`command:create:${name}`),
      threadId,
      projectId: ProjectId.make("project:remote-delegated-task"),
      title: "Parent",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    yield* sink.write({
      commandId: CommandId.make(`command:seed:${name}`),
      events: [
        {
          id: EventId.make(`event:seed-provider-thread:${name}`),
          type: "provider-thread.updated",
          threadId,
          driver,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: providerThreadId,
            driver,
            providerInstanceId: instanceId,
            providerSessionId: null,
            appThreadId: threadId,
            ownerNodeId: rootNodeId,
            nativeThreadRef: { driver, nativeId: `native:${name}`, strength: "strong" },
            nativeConversationHeadRef: null,
            status: "active",
            firstRunOrdinal: 1,
            lastRunOrdinal: 1,
            handoffIds: [],
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          id: EventId.make(`event:seed-node:${name}`),
          type: "node.updated",
          threadId,
          runId,
          nodeId: rootNodeId,
          driver,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: rootNodeId,
            threadId,
            runId,
            parentNodeId: null,
            rootNodeId,
            kind: "root_turn",
            status: "running",
            countsForRun: true,
            providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            runtimeRequestId: null,
            checkpointScopeId: null,
            startedAt: now,
            completedAt: null,
          },
        },
        {
          id: EventId.make(`event:seed-run:${name}`),
          type: "run.updated",
          threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: runId,
            threadId,
            ordinal: 1,
            providerInstanceId: instanceId,
            modelSelection,
            providerThreadId,
            userMessageId: MessageId.make(`message:seed-user:${name}`),
            rootNodeId,
            activeAttemptId: null,
            status: "running",
            requestedAt: now,
            startedAt: now,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          },
        },
      ],
    });
    return { threadId, runId, rootNodeId, now };
  });

const remoteChild = {
  environmentId: EnvironmentId.make("environment:box"),
  threadId: ThreadId.make("thread:on-the-box"),
  label: "Box",
  title: "Run the suite there.",
};

/** Writes a task row the way the removed remote delegation used to record it. */
const seedLegacyRemoteTask = (parent: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly rootNodeId: NodeId;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const taskId = NodeId.make(`node:legacy-remote:${parent.threadId}`);
    yield* sink.write({
      commandId: CommandId.make(`command:seed-legacy-remote:${parent.threadId}`),
      events: [
        {
          id: EventId.make(`event:seed-legacy-remote:${parent.threadId}`),
          type: "subagent.updated",
          threadId: parent.threadId,
          runId: parent.runId,
          nodeId: taskId,
          driver: remoteDriver,
          providerInstanceId: instanceId,
          occurredAt: parent.now,
          payload: {
            id: taskId,
            threadId: parent.threadId,
            runId: parent.runId,
            parentNodeId: parent.rootNodeId,
            origin: "app_owned",
            createdBy: "agent",
            driver: remoteDriver,
            providerInstanceId: instanceId,
            providerThreadId: null,
            childThreadId: null,
            remoteChild,
            nativeTaskRef: null,
            prompt: "Run the suite there.",
            title: "Run the suite there.",
            model: "gpt-5.4",
            status: "running",
            result: null,
            startedAt: parent.now,
            completedAt: null,
            updatedAt: parent.now,
            completionWake: "always",
            completionDelivery: { state: "pending", observedByRunId: null },
          },
        },
      ],
    });
    return taskId;
  });

it.layer(layerTest)("a delegated task in a removed linked environment", (it) => {
  it.effect("refuses new remote delegation commands without recording or running work here", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* seedLiveParent("refuses");
      const request = {
        type: "delegated_task.remote.request" as const,
        commandId: CommandId.make("command:remote-delegate:refuses"),
        parentThreadId: parent.threadId,
        parentRunId: parent.runId,
        parentNodeId: parent.rootNodeId,
        task: "Run the suite there.",
        driver: remoteDriver,
        modelSelection,
        remoteChild,
        completionWake: "always" as const,
      };
      const refused = yield* orchestrator.dispatch(request).pipe(Effect.flip);
      assert.equal(refused._tag, "OrchestratorDispatchError");
      assert.include(String(refused.cause), "Linked environments were removed");
      const projection = yield* orchestrator.getThreadProjection(parent.threadId);
      assert.equal(projection.subagents.length, 0);
      assert.equal(yield* orchestrator.getThreadShell(remoteChild.threadId), null);

      for (const command of [
        {
          type: "delegated_task.remote.complete" as const,
          commandId: CommandId.make("command:remote-complete:refuses"),
          parentThreadId: parent.threadId,
          taskId: NodeId.make("node:remote-task"),
          status: "completed" as const,
          result: "Done there.",
          stoppedThere: "ran-out" as const,
        },
        {
          type: "delegated_task.remote.stop" as const,
          commandId: CommandId.make("command:remote-stop:refuses"),
          parentThreadId: parent.threadId,
          taskId: NodeId.make("node:remote-task"),
        },
      ]) {
        const rejected = yield* orchestrator.dispatch(command).pipe(Effect.flip);
        assert.equal(rejected._tag, "OrchestratorDispatchError");
        assert.include(String(rejected.cause), "Linked environments were removed");
      }
    }),
  );

  it.effect("keeps an old remote task readable and does not block archiving its parent", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* seedLiveParent("legacy");
      const taskId = yield* seedLegacyRemoteTask(parent);
      const projection = yield* orchestrator.getThreadProjection(parent.threadId);
      const task = projection.subagents.find((candidate) => candidate.id === taskId);
      assert.equal(task?.childThreadId, null);
      assert.deepEqual(task?.remoteChild, remoteChild);
      assert.equal(task?.status, "running");
      // Nothing was created here for the remote child.
      assert.equal(yield* orchestrator.getThreadShell(remoteChild.threadId), null);

      // A report or stop for the old task is refused; nothing is sent anywhere.
      const complete = yield* orchestrator
        .dispatch({
          type: "delegated_task.remote.complete",
          commandId: CommandId.make("command:remote-complete:legacy"),
          parentThreadId: parent.threadId,
          taskId,
          status: "completed",
          result: "Done there.",
          stoppedThere: "ran-out",
        })
        .pipe(Effect.flip);
      assert.equal(complete._tag, "OrchestratorDispatchError");
      const stop = yield* orchestrator
        .dispatch({
          type: "delegated_task.remote.stop",
          commandId: CommandId.make("command:remote-stop:legacy"),
          parentThreadId: parent.threadId,
          taskId,
        })
        .pipe(Effect.flip);
      assert.equal(stop._tag, "OrchestratorDispatchError");

      // Nothing here can stop it there, so it must not block archiving.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("command:archive:legacy"),
        threadId: parent.threadId,
      });
      assert.isNotNull((yield* orchestrator.getThreadShell(parent.threadId))?.archivedAt);
    }),
  );
});
