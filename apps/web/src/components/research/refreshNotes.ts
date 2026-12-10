import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";

/**
 * Reloads a subject's papers and notes, and which of its notes other subjects hold. A change to a
 * note can put both out of date: the second also says whether the copies still say the same.
 */
export function refreshNotes(environmentId: EnvironmentId, projectId: ProjectId) {
  appAtomRegistry.refresh(projectEnvironment.researchList({ environmentId, input: { projectId } }));
  appAtomRegistry.refresh(
    projectEnvironment.researchNoteLinks({ environmentId, input: { projectId } }),
  );
}
