import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import type { PaperCitation } from "@t3tools/contracts";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { toastManager } from "../ui/toast";
import { formatResearchError } from "./researchErrors";

export function useSavePaperNote() {
  const gt = useGT();
  const save = useAtomCommand(projectEnvironment.researchSaveNote, { reportFailure: false });
  return async (citation: PaperCitation, comment: string) => {
    const { environmentId, paper, text, start } = citation;
    const result = await save({
      environmentId,
      input: {
        projectId: paper.projectId,
        passage: { paperId: paper.paperId, page: paper.page, start, text },
        comment,
      },
    });
    if (result._tag === "Success") {
      appAtomRegistry.refresh(
        projectEnvironment.researchList({ environmentId, input: { projectId: paper.projectId } }),
      );
      toastManager.add({ type: "success", title: gt("Note saved") });
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt("Could not save the note"),
        description: formatResearchError(result.cause),
      });
    }
    return result._tag === "Success";
  };
}
