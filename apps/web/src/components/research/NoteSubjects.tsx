import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ResearchNote } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { formatResearchError } from "./researchErrors";

type Props = { environmentId: EnvironmentId; projectId: ProjectId; note: ResearchNote };

/** The other subjects of this environment, and those among them that hold the note too. */
function useNoteSubjects({ environmentId, projectId, note }: Props) {
  const links = useEnvironmentQuery(
    projectEnvironment.researchNoteLinks({ environmentId, input: { projectId } }),
  );
  const others = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && project.id !== projectId && !project.isScratch,
  );
  const holders = links.data?.find((link) => link.noteId === note.id)?.projectIds ?? [];
  return {
    loaded: links.data !== undefined,
    also: others.filter((project) => holders.includes(project.id)),
    free: others.filter((project) => !holders.includes(project.id)),
  };
}

/** Where a note came from and which other subjects hold it, as one quiet line each. */
export function NoteSubjects(props: Props) {
  const gt = useGT();
  const { also } = useNoteSubjects(props);
  // Said only while the subject it came from no longer shows among the holders, by deletion
  // there or by this folder having been carried to another computer.
  const origin = also.some((project) => project.title === props.note.origin?.subject)
    ? undefined
    : props.note.origin;
  if (!origin && also.length === 0) return null;
  return (
    <div className="space-y-1 text-muted-foreground">
      {origin && <p>{gt("Linked from {subject}", { subject: origin.subject })}</p>}
      {also.length > 0 && (
        <p>
          {gt("Also in: {subjects}", {
            subjects: also.map((project) => project.title).join(gt(", ")),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Puts the note into another subject as well. The button is absent while there is no subject left
 * to link to. A note leaves a subject by being deleted there.
 */
export function LinkNoteMenu(props: Props) {
  const gt = useGT();
  const { environmentId, projectId, note } = props;
  const { loaded, free } = useNoteSubjects(props);
  const link = useAtomCommand(projectEnvironment.researchLinkNote, { reportFailure: false });
  if (!loaded || free.length === 0) return null;
  const linkTo = async (toProjectId: ProjectId, title: string) => {
    const result = await link({
      environmentId,
      input: { projectId, noteId: note.id, toProjectId },
    });
    appAtomRegistry.refresh(
      projectEnvironment.researchNoteLinks({ environmentId, input: { projectId } }),
    );
    if (result._tag === "Success")
      toastManager.add({ type: "success", title: gt("Linked to {subject}", { subject: title }) });
    else if (!isAtomCommandInterrupted(result))
      toastManager.add({
        type: "error",
        title: gt("Could not link the note"),
        description: formatResearchError(result.cause),
      });
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            aria-label={gt("Link to another subject")}
          />
        }
      >
        {gt("Link", { $context: "verb, button that also puts a note into another subject" })}
      </MenuTrigger>
      <MenuPopup side="bottom" align="end">
        {free.map((project) => (
          <MenuItem key={project.id} onClick={() => void linkTo(project.id, project.title)}>
            {project.title}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
