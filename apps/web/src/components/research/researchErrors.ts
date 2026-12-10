import { type ResearchErrorKey, ResearchErrorText } from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatEnvironmentQueryError } from "../../state/query";

/** Each research service error as a translatable message; its English matches the service's. */
export const RESEARCH_ERROR_MESSAGES: { readonly [Key in ResearchErrorKey]: string } = {
  subjectNotFound: msg("Subject not found."),
  materialsUnavailable: msg("Could not access subject materials."),
  invalidPath: msg("Invalid research material path."),
  descriptionFileTooLong: msg("subject.md is too long to edit here. Edit the file itself."),
  descriptionChanged: msg(
    "subject.md has changed since it was opened here. Save again to replace it.",
  ),
  descriptionTooLong: msg("The subject description is too long to save here."),
  unknownIndexVersion: msg("Unknown paper index version."),
  paperNotLinked: msg("Paper is not linked to this subject."),
  pdfChanged: msg("Original PDF has changed. Import the same PDF to restore it."),
  pdfMissing: msg("Original PDF is missing. Import the same PDF to restore it."),
  pageOutside: msg("Page is outside this PDF."),
  passageMismatch: msg("The selected passage does not match the original PDF page."),
  offsetOutside: msg("Offset is outside this PDF page."),
  pdfTooLarge: msg("Select a PDF of 32 MiB or less."),
  notPdf: msg("This file is not a PDF."),
  answerSelectionEmpty: msg("Select text in the answer before saving."),
  pdfUnreadable: msg(
    "Cannot read this PDF or page. Check for a damaged or password-protected document.",
  ),
  invalidPdf: msg("Invalid PDF."),
  pdfPassword: msg("This PDF is password-protected. Remove the password, then import it again."),
  passageOtherSubject: msg("The selected passage belongs to a different subject."),
  memoryUnavailable: msg("Could not access long-term memory."),
  memoryEntryGone: msg("This memory entry no longer exists."),
  memoryEntryEmpty: msg("Write the entry before saving."),
  memoryFull: msg("Long-term memory is full. Shorten or delete an entry first."),
  conversationUnreadable: msg("Could not read the conversation."),
  answerGone: msg("This answer is no longer in the subject's conversation."),
  noteGone: msg("This note is no longer in the subject's notes."),
  noteSameSubject: msg("The note is already in this subject."),
  noteNotExcerpt: msg("Conditions belong to a note that quotes a paper, not to a saved answer."),
  noteChanged: msg("This note has changed since it was opened here. Review it, then save again."),
};

const MESSAGE_BY_TEXT = new Map(
  (Object.keys(RESEARCH_ERROR_MESSAGES) as ResearchErrorKey[]).map((key) => [
    ResearchErrorText[key] as string,
    RESEARCH_ERROR_MESSAGES[key],
  ]),
);

/** A research request's error text in the window's language; other text stays as it is. */
export function researchErrorText(text: string, resolve: MessageResolver = m): string {
  const message = MESSAGE_BY_TEXT.get(text);
  return message === undefined ? text : resolve(message);
}

export function formatResearchError(
  cause: Cause.Cause<unknown>,
  resolve: MessageResolver = m,
): string {
  return researchErrorText(formatEnvironmentQueryError(cause, resolve), resolve);
}
