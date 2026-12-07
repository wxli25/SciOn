import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  NonNegativeInt,
  PositiveInt,
  PaperId,
  ResearchMaterials,
  ResearchNote,
  ResearchPaper,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ServerConfig from "../../../config.ts";
import * as Projects from "../../../project/ProjectService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    ServerConfig.ServerConfig,
    Projects.ProjectService,
    Threads.ThreadManagementService,
    Invocation.McpInvocationContext,
  ],
};
export const ResearchToolkit = Toolkit.make(
  // No `parameters`: an explicit empty struct is not a valid MCP input schema.
  Tool.make("research_list_papers", {
    ...shared,
    description:
      "List the PDFs linked to the calling thread's subject, with their page counts. `available` is false while the original file is missing from the library. Read their text with research_read_page.",
    success: Schema.Struct({ papers: ResearchMaterials.fields.papers }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("research_list_notes", {
    ...shared,
    description:
      "List the notes the user saved in the calling thread's subject, oldest first. Each has the exact excerpt, its PDF page and position, and the user's remark. A remark is the user's own judgement, not a claim of the paper. Quote excerpts verbatim and cite a note by copying its sourceLink into your answer. One call returns one batch: when nextOffset is not null, tell the user how many notes remain and ask before reading on.",
    parameters: Schema.Struct({ offset: Schema.optional(NonNegativeInt) }),
    success: Schema.Struct({
      total: NonNegativeInt,
      notes: Schema.Array(
        Schema.Struct({
          id: ResearchNote.fields.id,
          paperId: PaperId,
          page: PositiveInt,
          start: NonNegativeInt,
          quote: Schema.String,
          remark: Schema.String,
          paper: Schema.optionalKey(Schema.String),
          sourceLink: Schema.optionalKey(Schema.String),
        }),
      ),
      nextOffset: Schema.NullOr(NonNegativeInt),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("research_read_page", {
    ...shared,
    description:
      "Read text from a linked PDF in the calling thread's subject. Pages start at 1. Continue with nextOffset. For a clickable source, pass the exact quote and its absolute UTF-16 start on the page. A missing text layer returns empty text.",
    parameters: Schema.Struct({
      paperId: PaperId,
      page: PositiveInt,
      start: Schema.optional(NonNegativeInt),
      quote: Schema.optional(
        Schema.String.check(
          Schema.isNonEmpty(),
          Schema.isMaxLength(ASSISTANT_CITATION_MAX_TEXT_LENGTH),
        ),
      ),
    }),
    success: Schema.Struct({
      paper: ResearchPaper,
      page: PositiveInt,
      offset: NonNegativeInt,
      text: Schema.String,
      nextOffset: Schema.NullOr(NonNegativeInt),
      sourceLink: Schema.optionalKey(Schema.String),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
