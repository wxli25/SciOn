import { PaperSource, ResearchNote } from "./research.ts";
import * as Schema from "effect/Schema";
import { EnvironmentId, MessageId, NonNegativeInt, ThreadId } from "./baseSchemas.ts";

export const ASSISTANT_CITATION_MAX_TEXT_LENGTH = 8_000;
export const ASSISTANT_CITATION_MAX_COMMENT_LENGTH = 8_000;
export const ASSISTANT_CITATION_CONTEXT_LENGTH = 32;
// Provider message IDs nest and re-encode their thread and turn IDs, so they outgrow a few hundred characters.
export const ASSISTANT_CITATION_MAX_ID_LENGTH = 4_096;

/** Positions are UTF-16 offsets, not Markdown offsets. */
const citationFields = {
  version: Schema.Literal(1),
  environmentId: EnvironmentId.check(Schema.isMaxLength(ASSISTANT_CITATION_MAX_ID_LENGTH)),
  threadId: ThreadId.check(Schema.isMaxLength(ASSISTANT_CITATION_MAX_ID_LENGTH)),
  text: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(ASSISTANT_CITATION_MAX_TEXT_LENGTH),
  ),
  comment: Schema.optional(
    Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_MAX_COMMENT_LENGTH)),
  ),
  start: NonNegativeInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  end: NonNegativeInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  prefix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
  suffix: Schema.String.check(Schema.isMaxLength(ASSISTANT_CITATION_CONTEXT_LENGTH)),
} as const;

const validSelection = Schema.makeFilter(
  (citation: { start: number; end: number; text: string }) =>
    citation.end > citation.start && citation.text.trim().length > 0,
);
export const MessageCitation = Schema.Struct({
  ...citationFields,
  messageId: MessageId.check(Schema.isMaxLength(ASSISTANT_CITATION_MAX_ID_LENGTH)),
  paper: Schema.optional(Schema.Never),
  noteId: Schema.optional(Schema.Never),
}).check(validSelection);
export const PaperCitation = Schema.Struct({
  ...citationFields,
  paper: PaperSource,
  /** Set when the excerpt is cited from a saved note. Its comment starts as the note's remark. */
  noteId: Schema.optional(ResearchNote.fields.id),
  explainIn: Schema.optional(
    Schema.String.check(Schema.isPattern(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/)),
  ),
  messageId: Schema.optional(Schema.Never),
}).check(Schema.makeFilter(({ start, end, text }) => end === start + text.length));
export type PaperCitation = typeof PaperCitation.Type;
export const AssistantCitation = Schema.Union([MessageCitation, PaperCitation]).check(
  validSelection,
);
export type AssistantCitation = typeof AssistantCitation.Type;
