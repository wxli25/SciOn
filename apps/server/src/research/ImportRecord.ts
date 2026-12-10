import {
  PAPER_IMPORTED_NOTICE,
  RunId,
  TurnItemId,
  type ProjectId,
  type ResearchPaper,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../orchestration-v2/EventSink.ts";

/**
 * Leaves one line in the conversation a paper was imported from. It is a notice, not a message:
 * no turn starts and the agent is not sent it. The line names the paper; the window words it.
 */
export class PaperImportRecord extends Context.Reference<{
  readonly record: (
    projectId: ProjectId,
    threadId: ThreadId,
    paper: ResearchPaper,
  ) => Effect.Effect<void>;
}>("scion/research/PaperImportRecord", {
  defaultValue: () => ({ record: () => Effect.void }),
}) {}

export const layer = Layer.effect(
  PaperImportRecord,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const eventSink = yield* EventSink.EventSinkV2;
    const ids = yield* IdAllocator.IdAllocatorV2;
    return {
      record: Effect.fn("PaperImportRecord.record")(
        function* (projectId: ProjectId, threadId: ThreadId, paper: ResearchPaper) {
          // The line follows the latest turn the conversation still shows. A conversation that is not
          // this subject's, or that only exists as a draft in the window, gets none.
          const rows = yield* sql<{ runId: string | null }>`
          SELECT (
            SELECT r.run_id FROM orchestration_v2_projection_runs r
            WHERE r.thread_id = t.thread_id AND r.status NOT IN ('rolled_back', 'queued', 'cancelled')
            ORDER BY r.ordinal DESC LIMIT 1
          ) AS runId
          FROM orchestration_v2_projection_threads t
          WHERE t.thread_id = ${threadId} AND t.project_id = ${projectId}
        `;
          const row = rows[0];
          if (!row) return;
          const runId = row.runId === null ? null : RunId.make(row.runId);
          const now = yield* DateTime.now;
          yield* eventSink.write({
            events: [
              {
                id: yield* ids.allocate.event({ threadId }),
                type: "turn-item.updated",
                threadId,
                ...(runId === null ? {} : { runId }),
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`paper-imported:${threadId}:${paper.id}`),
                  threadId,
                  runId,
                  nodeId: null,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  // EventSink allocates the real position, after the turn's existing items.
                  ordinal: 0,
                  status: "completed",
                  title: PAPER_IMPORTED_NOTICE,
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  type: "system_notice",
                  level: "info",
                  message: paper.title,
                },
              },
            ],
          });
        },
        // The paper is imported either way; only its line in the conversation is lost.
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not record the paper import", { cause }),
        ),
      ),
    };
  }),
);
