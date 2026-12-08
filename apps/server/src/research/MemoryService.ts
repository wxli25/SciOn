import type { ProjectId, ResearchMemoryEntry } from "@t3tools/contracts";
import { ResearchErrorText } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { MEMORY_MAX_PARTS, memoryParts } from "./SubjectContext.ts";

/** `message` is written for the person or agent who asked for the change. */
export class SubjectMemoryError extends Schema.TaggedError<SubjectMemoryError>()(
  "SubjectMemoryError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * A subject's long-term memory: short entries the user writes or approves. Everything saved here
 * reaches the agent in full, so a save that would not fit is refused instead of being cut later.
 */
export function subjectMemory(sql: SqlClient.SqlClient) {
  const failed = (cause: unknown) =>
    new SubjectMemoryError({ message: ResearchErrorText.memoryUnavailable, cause });
  const list = (projectId: ProjectId) =>
    sql<ResearchMemoryEntry>`
      SELECT id, text FROM research_memory WHERE project_id = ${projectId} ORDER BY id
    `.pipe(Effect.mapError(failed));

  /** Without an id the text becomes a new entry; with one it replaces that entry, and empty text deletes it. */
  const save = Effect.fn("SubjectMemory.save")(function* (input: {
    readonly projectId: ProjectId;
    readonly id?: number | undefined;
    readonly text: string;
  }) {
    const text = input.text.trim();
    const { projectId, id } = input;
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const current = yield* list(projectId);
          if (id !== undefined && !current.some((entry) => entry.id === id))
            return yield* new SubjectMemoryError({
              message: ResearchErrorText.memoryEntryGone,
            });
          if (text === "") {
            if (id === undefined)
              return yield* new SubjectMemoryError({ message: ResearchErrorText.memoryEntryEmpty });
            yield* sql`DELETE FROM research_memory WHERE id = ${id} AND project_id = ${projectId}`;
            return current.filter((entry) => entry.id !== id);
          }
          // The exact number is unknown before the insert; a long placeholder keeps the check safe.
          const next =
            id === undefined
              ? [...current, { id: Number.MAX_SAFE_INTEGER, text }]
              : current.map((entry) => (entry.id === id ? { id, text } : entry));
          if (memoryParts(next).length > MEMORY_MAX_PARTS)
            return yield* new SubjectMemoryError({
              message: ResearchErrorText.memoryFull,
            });
          if (id === undefined)
            yield* sql`INSERT INTO research_memory (project_id, text) VALUES (${projectId}, ${text})`;
          else
            yield* sql`UPDATE research_memory SET text = ${text} WHERE id = ${id} AND project_id = ${projectId}`;
          return yield* list(projectId);
        }),
      )
      .pipe(
        Effect.mapError((cause) => (cause._tag === "SubjectMemoryError" ? cause : failed(cause))),
      );
  });

  return { list, save };
}
