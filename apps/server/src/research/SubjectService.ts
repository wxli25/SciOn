import {
  CommandId,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type ModelSelection,
  OrchestrationDispatchCommandError,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ServerSettingsService } from "../serverSettings.ts";

export const makeOpenSubject = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* ProjectService;
  const registry = yield* ProviderInstanceRegistry;
  const launches = yield* ThreadLaunchService;
  const settings = yield* ServerSettingsService;

  const claim = Effect.fn("SubjectService.claim")(function* (projectId: ProjectId) {
    const [bound] = yield* sql<{ threadId: ThreadId; existsInProject: number; pending: number }>`
      SELECT s.main_thread_id AS threadId, t.thread_id IS NULL AS pending,
        (t.project_id = ${projectId} AND t.deleted_at IS NULL AND t.archived_at IS NULL) AS existsInProject
      FROM research_subjects s LEFT JOIN orchestration_v2_projection_threads t
        ON t.thread_id = s.main_thread_id WHERE s.project_id = ${projectId}
    `;
    if (bound?.existsInProject) return { threadId: bound.threadId, create: false };
    if (bound?.pending) return { threadId: bound.threadId, create: true };

    // An existing subject keeps its earliest local user conversation, even if a newer
    // branch or delegated task was the last one active.
    const [existing] = yield* sql<{ threadId: ThreadId }>`
      SELECT thread_id AS threadId FROM orchestration_v2_projection_threads
      WHERE project_id = ${projectId} AND archived_at IS NULL AND deleted_at IS NULL
        AND json_extract(payload_json, '$.createdBy') = 'user'
        AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
        AND json_extract(payload_json, '$.worktreePath') IS NULL
        AND json_extract(payload_json, '$.delegatedFrom') IS NULL
        AND json_extract(payload_json, '$.workflowRun') IS NULL
      ORDER BY created_at, thread_id LIMIT 1
    `;
    const threadId = existing?.threadId ?? ThreadId.make(yield* random.uuidV4());
    yield* sql`INSERT INTO research_subjects (project_id, main_thread_id) VALUES (${projectId}, ${threadId})
      ON CONFLICT(project_id) DO UPDATE SET main_thread_id = excluded.main_thread_id`;
    return { threadId, create: existing === undefined };
  });

  return Effect.fn("SubjectService.open")(
    function* (input: {
      readonly projectId: ProjectId;
      readonly preferredModel: ModelSelection | null;
    }) {
      const project = yield* projects.getShell(input.projectId);
      if (Option.isNone(project)) {
        return yield* new OrchestrationDispatchCommandError({ message: "Project not found." });
      }
      const { threadId, create } = yield* sql.withTransaction(claim(input.projectId));
      if (create) {
        // The assignment commits before launch. Both IDs are reused if the process or
        // socket stops between the two writes, and the orchestrator deduplicates the command.
        const machineSettings = yield* settings.getSettings;
        const defaults = resolveProjectSettings(
          machineSettings,
          input.projectId,
          project.value,
        ).settings;
        const enabled = (yield* registry.listInstances).filter((instance) =>
          resolveProjectProviderInstanceEnabled(
            machineSettings,
            input.projectId,
            instance.instanceId,
          ),
        );
        // A saved default can refer to an agent that this version no longer offers.
        let modelSelection = [defaults.defaultModelSelection, input.preferredModel].find(
          (selection) =>
            selection != null &&
            enabled.some((instance) => instance.instanceId === selection.instanceId),
        );
        if (!modelSelection) {
          const first = enabled[0];
          if (!first)
            return yield* new OrchestrationDispatchCommandError({
              message: "No providers available",
            });
          const { models } = yield* first.snapshot.getSnapshot;
          const model =
            models.find((entry) => entry.isDefault)?.slug ??
            models[0]?.slug ??
            DEFAULT_MODEL_BY_PROVIDER[first.driverKind];
          if (!model)
            return yield* new OrchestrationDispatchCommandError({
              message: "No providers available",
            });
          modelSelection = { instanceId: first.instanceId, model };
        }
        yield* launches.launch({
          commandId: CommandId.make(`subject-main:${threadId}`),
          threadId,
          projectId: input.projectId,
          title: project.value.title,
          modelSelection,
          runtimeMode: defaults.defaultRuntimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        });
      }
      return { threadId };
    },
    Effect.mapError((cause) =>
      cause._tag === "OrchestrationDispatchCommandError"
        ? cause
        : new OrchestrationDispatchCommandError({
            message: "Could not open the subject conversation.",
            cause,
          }),
    ),
  );
});
