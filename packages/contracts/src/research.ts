import * as Schema from "effect/Schema";
import { MessageId, NonNegativeInt, PositiveInt, ProjectId, ThreadId } from "./baseSchemas.ts";

export const PAPER_MAX_BYTES = 32 * 1024 * 1024;
export const PaperId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Title = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(255));
export const PaperSource = Schema.Struct({
  projectId: ProjectId,
  paperId: PaperId,
  page: PositiveInt,
  title: Title,
});
export type PaperSource = typeof PaperSource.Type;

export const PaperPassage = Schema.Struct({
  paperId: PaperId,
  page: PositiveInt,
  start: NonNegativeInt,
  text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(8000)),
});
export type PaperPassage = typeof PaperPassage.Type;
export const ResearchPaper = Schema.Struct({
  id: PaperId,
  title: Title,
  pages: PositiveInt,
});
export type ResearchPaper = typeof ResearchPaper.Type;
export const NoteId = PaperId;
const NoteComment = Schema.String.check(Schema.isMaxLength(8000));
/** Where a sentence of an assistant answer sits, in the rendered text of its message. */
const AnswerSelection = {
  threadId: ThreadId,
  messageId: MessageId.check(Schema.isMaxLength(4096)),
  text: PaperPassage.fields.text,
  start: NonNegativeInt,
  end: NonNegativeInt,
  prefix: Schema.String.check(Schema.isMaxLength(32)),
  suffix: Schema.String.check(Schema.isMaxLength(32)),
};
export const ANSWER_WRITER_MAX_LENGTH = 255;
/** The answer's words are the agent's, so the note names the agent and model that wrote them. */
export const AnswerExcerpt = Schema.Struct({
  ...AnswerSelection,
  agent: Schema.String.check(Schema.isMaxLength(ANSWER_WRITER_MAX_LENGTH)),
  model: Schema.String.check(Schema.isMaxLength(ANSWER_WRITER_MAX_LENGTH)),
});
export type AnswerExcerpt = typeof AnswerExcerpt.Type;
/** A note keeps an excerpt of a paper, or a sentence an agent wrote with the paper passages it cited. */
export const ResearchNote = Schema.Union([
  Schema.Struct({ id: NoteId, passage: PaperPassage, comment: NoteComment }),
  Schema.Struct({
    id: NoteId,
    answer: AnswerExcerpt,
    /** Passages the answer linked next to the sentence, each checked against its PDF when saved. */
    evidence: Schema.Array(PaperPassage),
    comment: NoteComment,
  }),
]);
export type ResearchNote = typeof ResearchNote.Type;
export const ResearchMaterials = Schema.Struct({
  papers: Schema.Array(
    ResearchPaper.mapFields((fields) => ({ ...fields, available: Schema.Boolean })),
  ),
  notes: Schema.Array(ResearchNote),
});
export type ResearchMaterials = typeof ResearchMaterials.Type;
export const ResearchReadInput = Schema.Struct({ projectId: ProjectId, paperId: PaperId });
export const ResearchImportInput = Schema.Struct({
  projectId: ProjectId,
  title: Title,
  data: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(PAPER_MAX_BYTES / 3))),
});
export const ResearchSaveInput = Schema.Struct({
  projectId: ProjectId,
  passage: PaperPassage,
  comment: NoteComment,
});
export const ResearchSaveAnswerInput = Schema.Struct({
  projectId: ProjectId,
  answer: Schema.Struct(AnswerSelection),
  evidence: Schema.Array(PaperPassage).check(Schema.isMaxLength(20)),
  comment: NoteComment,
});

// A subject's background is everything the agent is told without asking: the description the
// user keeps in subject.md and the long-term memory entries kept in the app data directory.
/** subject.md is read up to this many bytes, so a longer description could not be shown again. */
export const SUBJECT_DESCRIPTION_MAX_LENGTH = 16384;
export const RESEARCH_MEMORY_MAX_LENGTH = 1000;
export const ResearchMemoryEntry = Schema.Struct({
  id: PositiveInt,
  text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(RESEARCH_MEMORY_MAX_LENGTH)),
});
export type ResearchMemoryEntry = typeof ResearchMemoryEntry.Type;
export const ResearchBackground = Schema.Struct({
  root: Schema.String,
  description: Schema.String,
  memory: Schema.Array(ResearchMemoryEntry),
});
export type ResearchBackground = typeof ResearchBackground.Type;
/** `previous` is the description the editor loaded; the save is refused when the file has changed since. */
export const ResearchDescriptionInput = Schema.Struct({
  projectId: ProjectId,
  description: Schema.String.check(Schema.isMaxLength(SUBJECT_DESCRIPTION_MAX_LENGTH)),
  previous: Schema.String,
});
/** Without an id the text becomes a new entry; with one it replaces that entry, and empty text deletes it. */
export const ResearchMemoryInput = Schema.Struct({
  projectId: ProjectId,
  id: Schema.optional(PositiveInt),
  text: Schema.String.check(Schema.isMaxLength(RESEARCH_MEMORY_MAX_LENGTH)),
});
