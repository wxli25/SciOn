import * as Schema from "effect/Schema";
import { NonNegativeInt, PositiveInt, ProjectId } from "./baseSchemas.ts";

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
export const ResearchNote = Schema.Struct({
  id: PaperId,
  passage: PaperPassage,
  comment: Schema.String.check(Schema.isMaxLength(8000)),
});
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
  comment: Schema.String.check(Schema.isMaxLength(8000)),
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
