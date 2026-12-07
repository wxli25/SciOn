import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ServerConfig from "../../../config.ts";
import * as Projects from "../../../project/ProjectService.ts";
import { paperLibrary } from "../../../research/PaperLibrary.ts";
import * as Access from "../../McpToolAccess.ts";
import { readCaller, assertLiveCaller, unavailable } from "../../threadAccess.ts";
import { ResearchToolkit } from "./tools.ts";

export const layer = Access.toLayer(ResearchToolkit, {
  research_read_page: Access.readsAsCaller(({ paperId, page, start = 0, quote }) =>
    Effect.gen(function* () {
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
      const result = yield* Effect.tryPromise({
        try: () =>
          paperLibrary(stateDir).readPage(project.value.workspaceRoot, paperId, page, start, quote),
        catch: (cause) =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: cause instanceof Error ? cause.message : "Could not read the PDF page.",
          }),
      });
      if (quote === undefined) return result;
      return {
        ...result,
        sourceLink: serializeAssistantCitation({
          version: 1,
          environmentId: scope.environmentId,
          threadId: (caller.lineage.sideChat && caller.lineage.parentThreadId) || caller.id,
          paper: { projectId: caller.projectId, paperId, page, title: result.paper.title },
          text: quote,
          start,
          end: start + quote.length,
          prefix: "",
          suffix: "",
        }),
      };
    }),
  ),
});
