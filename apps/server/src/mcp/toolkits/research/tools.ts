import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  NonNegativeInt,
  NOTE_CONDITIONS_MAX_LENGTH,
  NoteId,
  PositiveInt,
  PaperId,
  ResearchBackground,
  ResearchMaterials,
  ResearchMemoryInput,
  ResearchPaper,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../../../config.ts";
import * as Projects from "../../../project/ProjectService.ts";
import { ComparisonInput } from "../../../research/ComparisonService.ts";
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
/** A paper excerpt as an agent receives it. `sourceLink` is absent once the paper is unlinked. */
const excerpt = {
  paperId: PaperId,
  page: PositiveInt,
  start: NonNegativeInt,
  quote: Schema.String,
  paper: Schema.optionalKey(Schema.String),
  sourceLink: Schema.optionalKey(Schema.String),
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
      "List the notes the user saved in the calling thread's subject, oldest first. A note from a paper has the exact excerpt, its PDF page and position, and the user's remark. A note with answerBy is a sentence that agent wrote in this subject's conversation: it is the agent's statement, not a paper's words, and its evidence lists the paper passages the answer cited beside it, each checked against its PDF. A remark is the user's own judgement, not a claim of the paper. conditions is what the user says the excerpt holds under; conditionsAddedByAgent is what the agent named in conditionsAgent read from the paper, not the user's words. standing is set when the authors only suppose the excerpt: keep that wording when you restate it. checkedByResearcher means the user checked that the paper says this, not that it is true. Quote excerpts verbatim and cite a note or a piece of evidence by copying its sourceLink into your answer. One call returns one batch: when nextOffset is not null, tell the user how many notes remain and ask before reading on.",
    parameters: Schema.Struct({ offset: Schema.optional(NonNegativeInt) }),
    success: Schema.Struct({
      total: NonNegativeInt,
      notes: Schema.Array(
        Schema.Struct({
          id: NoteId,
          ...excerpt,
          // Absent on a note saved from an answer, which has answerBy and evidence instead.
          paperId: Schema.optionalKey(PaperId),
          page: Schema.optionalKey(PositiveInt),
          start: Schema.optionalKey(NonNegativeInt),
          remark: Schema.String,
          conditions: Schema.optionalKey(Schema.String),
          conditionsAddedByAgent: Schema.optionalKey(Schema.String),
          conditionsAgent: Schema.optionalKey(Schema.String),
          standing: Schema.optionalKey(Schema.String),
          checkedByResearcher: Schema.optionalKey(Schema.Boolean),
          answerBy: Schema.optionalKey(Schema.String),
          evidence: Schema.optionalKey(Schema.Array(Schema.Struct(excerpt))),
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
  Tool.make("research_note_conditions", {
    ...shared,
    description:
      "Add the conditions a saved paper excerpt holds under, for a note of the calling thread's subject: the dataset, the metric, the setup, the edition, or who is speaking. Read them from the paper with research_read_page first and write only what the paper states. They are kept apart from the user's own conditions and shown as added by you. Calling again for the same note replaces what an agent added before; empty conditions removes it. Not for a note saved from an answer.",
    parameters: Schema.Struct({
      noteId: NoteId,
      conditions: Schema.String.check(Schema.isMaxLength(NOTE_CONDITIONS_MAX_LENGTH)),
    }),
    success: Schema.Struct({ noteId: NoteId, saved: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("research_remember", {
    ...shared,
    dependencies: [...shared.dependencies, SqlClient.SqlClient],
    description:
      "Save one entry in the long-term memory of the calling thread's subject. Use it when the user asks you to remember something for later conversations, or accepts your offer to: a preference, a term and its translation, where the work stands, an open question. Never store what a paper says; that belongs in a note with its source. One fact per entry, in the user's language. Pass id to replace an entry from the subject background; id with empty text deletes it. Returns the memory after the change.",
    parameters: Schema.Struct({
      text: ResearchMemoryInput.fields.text,
      id: ResearchMemoryInput.fields.id,
    }),
    success: Schema.Struct({ memory: ResearchBackground.fields.memory }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("research_save_comparison", {
    ...shared,
    description:
      "Save a comparison of papers of the calling thread's subject as a table in outputs/, one row per paper. Read the pages with research_read_page first. A cell that states a finding needs its page and a quote copied from that page; every quote is checked against the PDF and nothing is saved unless all are found. Leave value empty where the paper does not say, never fill it from memory: the cell is saved as not stated. Saving under the same title replaces that table. Returns the file's path in the subject folder; tell the user.",
    parameters: ComparisonInput,
    success: Schema.Struct({
      path: Schema.String,
      cited: NonNegativeInt,
      notStated: NonNegativeInt,
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
