import {
  ANSWER_WRITER_MAX_LENGTH,
  PROVIDER_DISPLAY_NAMES,
  ProviderInstanceId,
  type MessageId,
  type ProjectId,
  type ProviderDriverKind,
  type ThreadId,
  ResearchErrorText,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";

/** `message` is written for the person who tried to save the note. */
export class AnswerSourceError extends Schema.TaggedError<AnswerSourceError>()(
  "AnswerSourceError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * Who wrote an assistant message of a subject's conversation. A note names the agent from the
 * conversation's own record, not from what the client says, and only for a message of that subject.
 */
export const answerSource = (
  sql: SqlClient.SqlClient,
  instances: Pick<ProviderInstanceRegistry["Service"], "getInstance">,
) =>
  Effect.fn("answerSource")(function* (
    projectId: ProjectId,
    threadId: ThreadId,
    messageId: MessageId,
  ) {
    const rows = yield* sql<{
      role: string;
      projectId: string;
      instanceId: string | null;
      model: string | null;
    }>`
      SELECT m.role AS role, t.project_id AS projectId,
        COALESCE(r.provider_instance_id, r.provider) AS instanceId,
        json_extract(r.payload_json, '$.modelSelection.model') AS model
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id
      WHERE m.thread_id = ${threadId} AND m.message_id = ${messageId}
    `.pipe(
      Effect.mapError(
        (cause) =>
          new AnswerSourceError({ message: ResearchErrorText.conversationUnreadable, cause }),
      ),
    );
    const row = rows[0];
    if (!row || row.projectId !== projectId || row.role !== "assistant")
      return yield* new AnswerSourceError({
        message: ResearchErrorText.answerGone,
      });
    // Both names end up in the note; one that outgrows the note's format is shortened, not refused.
    const model = typeof row.model === "string" ? row.model.slice(0, ANSWER_WRITER_MAX_LENGTH) : "";
    if (!row.instanceId) return { agent: "", model };
    // The name the user gave the agent, then the product's name; a removed agent keeps its id.
    const instance = yield* instances.getInstance(ProviderInstanceId.make(row.instanceId));
    const kind = (instance?.driverKind ?? row.instanceId) as ProviderDriverKind;
    const agent = instance?.displayName || PROVIDER_DISPLAY_NAMES[kind] || row.instanceId;
    return { agent: agent.slice(0, ANSWER_WRITER_MAX_LENGTH), model };
  });
