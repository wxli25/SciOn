import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ResearchNote } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { NoteRemarks } from "./NoteEditor";
import { refreshNotes } from "./refreshNotes";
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
  const link = links.data?.find((candidate) => candidate.noteId === note.id);
  const holders = link?.projectIds ?? [];
  return {
    loaded: links.data !== undefined,
    also: others.filter((project) => holders.includes(project.id)),
    free: others.filter((project) => !holders.includes(project.id)),
    differing: (link?.differing ?? []).flatMap((copy) => {
      const project = others.find((candidate) => candidate.id === copy.projectId);
      return project ? [{ ...copy, title: project.title }] : [];
    }),
  };
}

/**
 * Where a note came from and which other subjects hold it, as one quiet line each. A copy that no
 * longer says the same is shown with what it says, and can be taken over; the remark stays.
 */
export function NoteSubjects(props: Props) {
  const gt = useGT();
  const { environmentId, projectId, note } = props;
  const { also, differing } = useNoteSubjects(props);
  const link = useAtomCommand(projectEnvironment.researchLinkNote, { reportFailure: false });
  const take = async (fromProjectId: ProjectId) => {
    const result = await link({
      environmentId,
      input: {
        projectId: fromProjectId,
        noteId: note.id,
        toProjectId: projectId,
        replace: note.revision,
      },
    });
    refreshNotes(environmentId, projectId);
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result))
      toastManager.add({
        type: "error",
        title: gt("Could not use that version"),
        description: formatResearchError(result.cause),
      });
  };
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
      {differing.map((copy) => (
        <div key={copy.projectId} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3">
            <p>{gt("Reads differently in {subject}:", { subject: copy.title })}</p>
            <button
              type="button"
              className="shrink-0 hover:text-foreground"
              onClick={() => void take(copy.projectId)}
            >
              {gt("Use that version")}
            </button>
          </div>
          {"passage" in copy.note &&
            (copy.note.conditions ||
            copy.note.agentConditions ||
            copy.note.standing === "speculated" ||
            copy.note.checked ? (
              <NoteRemarks note={copy.note} />
            ) : (
              <p>{gt("No conditions or marks.")}</p>
            ))}
        </div>
      ))}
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
    refreshNotes(environmentId, projectId);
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
