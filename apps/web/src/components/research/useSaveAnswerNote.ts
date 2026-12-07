import type { AssistantCitation, PaperCitation, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useQuietThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** The server keeps at most this many paper passages with one answer note. */
const EVIDENCE_LIMIT = 20;

/**
 * Saves a sentence selected in an assistant answer as a note of the thread's subject, with the
 * paper passages the answer cites beside it. Null while the thread's subject is unknown.
 */
export function useSaveAnswerNote(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const projectId = useQuietThreadShell(threadRef)?.projectId;
  const save = useAtomCommand(projectEnvironment.researchSaveAnswerNote, { reportFailure: false });
  if (!projectId) return null;
  return async (selection: AssistantCitation, cited: ReadonlyArray<PaperCitation>) => {
    if (selection.paper) return false;
    const { environmentId, threadId, messageId, text, start, end, prefix, suffix } = selection;
    const result = await save({
      environmentId,
      input: {
        projectId,
        answer: { threadId, messageId, text, start, end, prefix, suffix },
        evidence: cited.slice(0, EVIDENCE_LIMIT).map((citation) => ({
          paperId: citation.paper.paperId,
          page: citation.paper.page,
          start: citation.start,
          text: citation.text,
        })),
        comment: "",
      },
    });
    if (result._tag === "Success") {
      appAtomRegistry.refresh(
        projectEnvironment.researchList({ environmentId, input: { projectId } }),
      );
      toastManager.add({ type: "success", title: gt("Note saved") });
    } else {
      // A floating button has no place for an inline message.
      toastManager.add({
        type: "error",
        title: gt("Could not save the note"),
        description: formatEnvironmentQueryError(result.cause),
      });
    }
    return result._tag === "Success";
  };
}
