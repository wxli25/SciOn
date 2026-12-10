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
export const NOTE_CONDITIONS_MAX_LENGTH = 4000;
/** Whether the authors report the excerpt as a finding or only suppose it. */
export const NoteStanding = Schema.Literals(["reported", "speculated"]);
export type NoteStanding = typeof NoteStanding.Type;
/** What the researcher can change on a note after saving it. */
const NoteRemarks = {
  comment: NoteComment,
  /** What the excerpt holds under: the dataset, the metric, the edition, who is speaking. */
  conditions: Schema.optional(Schema.String.check(Schema.isMaxLength(NOTE_CONDITIONS_MAX_LENGTH))),
  /** Left out for an excerpt the authors report. */
  standing: Schema.optional(NoteStanding),
  /** The researcher checked that the paper says this; it does not mean the claim is true. */
  checked: Schema.optional(Schema.Boolean),
};
/** Conditions an agent read from the paper. They stay apart from the researcher's own and name the agent. */
export const NoteAgentConditions = Schema.Struct({
  text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(NOTE_CONDITIONS_MAX_LENGTH)),
  agent: Schema.String.check(Schema.isMaxLength(ANSWER_WRITER_MAX_LENGTH)),
  model: Schema.String.check(Schema.isMaxLength(ANSWER_WRITER_MAX_LENGTH)),
});
export type NoteAgentConditions = typeof NoteAgentConditions.Type;
/** Changes with every edit of the note, also one made in notes.md by hand. */
const NoteRevision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
/** Set on a note put into this subject from another one: that subject's name and the note's revision there. */
const NoteOrigin = Schema.Struct({
  subject: Schema.String.check(Schema.isMaxLength(255)),
  revision: NoteRevision,
});
/** A note keeps an excerpt of a paper, or a sentence an agent wrote with the paper passages it cited. */
export const ResearchNote = Schema.Union([
  Schema.Struct({
    id: NoteId,
    passage: PaperPassage,
    ...NoteRemarks,
    agentConditions: Schema.optional(NoteAgentConditions),
    origin: Schema.optional(NoteOrigin),
    revision: NoteRevision,
  }),
  Schema.Struct({
    id: NoteId,
    answer: AnswerExcerpt,
    /** Passages the answer linked next to the sentence, each checked against its PDF when saved. */
    evidence: Schema.Array(PaperPassage),
    comment: NoteComment,
    origin: Schema.optional(NoteOrigin),
    revision: NoteRevision,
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
/** A system notice with this title records an import; its message is the paper's title. */
export const PAPER_IMPORTED_NOTICE = "scion.paper-imported";
/** With `threadId`, the subject's conversation keeps a line saying the paper was imported. */
export const ResearchImportInput = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.optional(ThreadId),
  title: Title,
  data: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(PAPER_MAX_BYTES / 3))),
});
export const ResearchSaveInput = Schema.Struct({
  projectId: ProjectId,
  passage: PaperPassage,
  comment: NoteComment,
});
/** `revision` is the note as the editor loaded it; the change is refused when it has changed since. */
export const ResearchUpdateNoteInput = Schema.Struct({
  projectId: ProjectId,
  noteId: NoteId,
  revision: NoteRevision,
  ...NoteRemarks,
  /** Removes the conditions an agent added; the researcher's own are in `conditions`. */
  dropAgentConditions: Schema.optional(Schema.Boolean),
});
/** Puts a note of `projectId` into the subject `toProjectId` as well. */
export const ResearchLinkNoteInput = Schema.Struct({
  projectId: ProjectId,
  noteId: NoteId,
  toProjectId: ProjectId,
  /**
   * The revision of the copy the other subject already holds. That copy then takes this note's
   * content and keeps its own remark; without it a copy that is already there is left alone.
   */
  replace: Schema.optional(NoteRevision),
});
/**
 * For each note of a subject that other subjects hold too, those subjects. `differing` are the
 * copies among them that no longer say the same as this subject's, the remark aside.
 */
export const ResearchNoteLinks = Schema.Array(
  Schema.Struct({
    noteId: NoteId,
    projectIds: Schema.Array(ProjectId),
    differing: Schema.Array(Schema.Struct({ projectId: ProjectId, note: ResearchNote })),
  }),
);
export type ResearchNoteLinks = typeof ResearchNoteLinks.Type;
export const ResearchDeleteNoteInput = Schema.Struct({
  projectId: ProjectId,
  noteId: NoteId,
  revision: NoteRevision,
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

/**
 * What the research services say when a request from the window fails. The window shows each in
 * its own language by this English text, so a service throws exactly these strings.
 */
export const ResearchErrorText = {
  subjectNotFound: "Subject not found.",
  materialsUnavailable: "Could not access subject materials.",
  invalidPath: "Invalid research material path.",
  descriptionFileTooLong: "subject.md is too long to edit here. Edit the file itself.",
  descriptionChanged: "subject.md has changed since it was opened here. Save again to replace it.",
  descriptionTooLong: "The subject description is too long to save here.",
  unknownIndexVersion: "Unknown paper index version.",
  paperNotLinked: "Paper is not linked to this subject.",
  pdfChanged: "Original PDF has changed. Import the same PDF to restore it.",
  pdfMissing: "Original PDF is missing. Import the same PDF to restore it.",
  pageOutside: "Page is outside this PDF.",
  passageMismatch: "The selected passage does not match the original PDF page.",
  offsetOutside: "Offset is outside this PDF page.",
  pdfTooLarge: "Select a PDF of 32 MiB or less.",
  notPdf: "This file is not a PDF.",
  answerSelectionEmpty: "Select text in the answer before saving.",
  pdfUnreadable:
    "Cannot read this PDF or page. Check for a damaged or password-protected document.",
  invalidPdf: "Invalid PDF.",
  pdfPassword: "This PDF is password-protected. Remove the password, then import it again.",
  passageOtherSubject: "The selected passage belongs to a different subject.",
  memoryUnavailable: "Could not access long-term memory.",
  memoryEntryGone: "This memory entry no longer exists.",
  memoryEntryEmpty: "Write the entry before saving.",
  memoryFull: "Long-term memory is full. Shorten or delete an entry first.",
  conversationUnreadable: "Could not read the conversation.",
  answerGone: "This answer is no longer in the subject's conversation.",
  noteGone: "This note is no longer in the subject's notes.",
  noteSameSubject: "The note is already in this subject.",
  noteNotExcerpt: "Conditions belong to a note that quotes a paper, not to a saved answer.",
  noteChanged: "This note has changed since it was opened here. Review it, then save again.",
} as const;
export type ResearchErrorKey = keyof typeof ResearchErrorText;
