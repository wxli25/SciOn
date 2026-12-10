import {
  ANSWER_WRITER_MAX_LENGTH,
  OrchestratorMcpFailure,
  PROVIDER_DISPLAY_NAMES,
} from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../../../config.ts";
import * as Projects from "../../../project/ProjectService.ts";
import { saveComparison } from "../../../research/ComparisonService.ts";
import { subjectMemory } from "../../../research/MemoryService.ts";
import { noteCatalog } from "../../../research/NoteCatalog.ts";
import { paperLibrary } from "../../../research/PaperLibrary.ts";
import * as Access from "../../McpToolAccess.ts";
import { readCaller, assertLiveCaller, unavailable } from "../../threadAccess.ts";
import { ResearchToolkit } from "./tools.ts";

/** Research tools reach only the subject of the conversation that calls them. */
const callerSubject = Effect.gen(function* () {
  const { scope, caller } = yield* readCaller().pipe(Effect.tap(assertLiveCaller));
  if (!caller)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "A subject conversation is required.",
    });
  const projects = yield* Projects.ProjectService;
  const project = yield* projects.getShell(caller.projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project))
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Subject not found.",
    });
  const { stateDir } = yield* ServerConfig.ServerConfig;
  return {
    library: paperLibrary(stateDir),
    root: project.value.workspaceRoot,
    // What the conversation's agent adds to a note carries its name and model.
    writer: {
      agent: (
        (PROVIDER_DISPLAY_NAMES as Record<string, string | undefined>)[caller.providerInstanceId] ??
        caller.providerInstanceId
      ).slice(0, ANSWER_WRITER_MAX_LENGTH),
      model: caller.modelSelection.model.slice(0, ANSWER_WRITER_MAX_LENGTH),
    },
    // Sources open beside the main conversation, also when a side chat cites them.
    source: {
      version: 1 as const,
      environmentId: scope.environmentId,
      threadId: (caller.lineage.sideChat && caller.lineage.parentThreadId) || caller.id,
      projectId: caller.projectId,
    },
  };
});

const reading = <A>(read: () => Promise<A>, fallback: string) =>
  Effect.tryPromise({
    try: read,
    catch: (cause) =>
      new OrchestratorMcpFailure({
        code: "invalid_request",
        message: cause instanceof Error ? cause.message : fallback,
      }),
  });

export const layer = Access.toLayer(ResearchToolkit, {
  research_list_papers: Access.readsAsCaller(() =>
    Effect.gen(function* () {
      const { library, root } = yield* callerSubject;
      const { papers } = yield* reading(() => library.list(root), "Could not list the papers.");
      return { papers };
    }),
  ),
  research_list_notes: Access.readsAsCaller(({ offset = 0 }) =>
    Effect.gen(function* () {
      const { library, root, source } = yield* callerSubject;
      const materials = yield* reading(() => library.list(root), "Could not list the notes.");
      const { projectId, ...thread } = source;
      return noteCatalog(materials, offset, {
        paper: (passage, paper, noteId) =>
          serializeAssistantCitation({
            ...thread,
            paper: { projectId, paperId: paper.id, page: passage.page, title: paper.title },
            ...(noteId === undefined ? {} : { noteId }),
            text: passage.text,
            start: passage.start,
            end: passage.start + passage.text.length,
            prefix: "",
            suffix: "",
          }),
        // Opens the message the sentence was saved from, in the conversation that holds it.
        answer: ({ agent: _agent, model: _model, ...selection }) =>
          serializeAssistantCitation({
            version: 1,
            environmentId: thread.environmentId,
            ...selection,
          }),
      });
    }),
  ),
  research_read_page: Access.readsAsCaller(({ paperId, page, start = 0, quote }) =>
    Effect.gen(function* () {
      const { library, root, source } = yield* callerSubject;
      const result = yield* reading(
        () => library.readPage(root, paperId, page, start, quote),
        "Could not read the PDF page.",
      );
      if (quote === undefined) return result;
      const { projectId, ...thread } = source;
      return {
        ...result,
        sourceLink: serializeAssistantCitation({
          ...thread,
          paper: { projectId, paperId, page, title: result.paper.title },
          text: quote,
          start,
          end: start + quote.length,
          prefix: "",
          suffix: "",
        }),
      };
    }),
  ),
  research_note_conditions: Access.actsAsCaller(({ noteId, conditions }) =>
    Effect.gen(function* () {
      const { library, root, writer } = yield* callerSubject;
      const note = yield* reading(
        () => library.annotate(root, noteId, { text: conditions, ...writer }),
        "Could not save the conditions.",
      );
      return { noteId: note.id, saved: "agentConditions" in note && !!note.agentConditions };
    }),
  ),
  research_remember: Access.actsAsCaller(({ text, id }) =>
    Effect.gen(function* () {
      const { source } = yield* callerSubject;
      const memory = yield* subjectMemory(yield* SqlClient.SqlClient)
        .save({ projectId: source.projectId, id, text })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorMcpFailure({
                code: cause.cause === undefined ? "invalid_request" : "orchestration_error",
                message: cause.message,
              }),
          ),
        );
      return { memory };
    }),
  ),
  research_save_comparison: Access.actsAsCaller((comparison) =>
    Effect.gen(function* () {
      const { library, root } = yield* callerSubject;
      return yield* reading(
        () => saveComparison(library, root, comparison),
        "Could not save the comparison.",
      );
    }),
  ),
});
