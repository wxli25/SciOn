import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  NonNegativeInt,
  PositiveInt,
  PaperId,
  ResearchPaper,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ServerConfig from "../../../config.ts";
import * as Projects from "../../../project/ProjectService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

export const ResearchToolkit = Toolkit.make(
  Tool.make("research_read_page", {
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
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      ServerConfig.ServerConfig,
      Projects.ProjectService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
