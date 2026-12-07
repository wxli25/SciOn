import { useGT } from "gt-react";
import type { PaperCitation } from "@t3tools/contracts";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { toastManager } from "../ui/toast";

export function useSavePaperNote() {
  const gt = useGT();
  const save = useAtomCommand(projectEnvironment.researchSaveNote);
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
    }
    return result._tag === "Success";
  };
}
