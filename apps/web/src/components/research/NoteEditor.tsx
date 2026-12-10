import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  NOTE_CONDITIONS_MAX_LENGTH,
  type EnvironmentId,
  type ProjectId,
  type ResearchNote,
} from "@t3tools/contracts";
import { useState } from "react";
import { useGT } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { formatResearchError } from "./researchErrors";

const NOTE_COMMENT_MAX_LENGTH = 8000;

/** What the researcher added to an excerpt, shown under it in the Notes panel. */
export function NoteRemarks({ note }: { note: ResearchNote }) {
  const gt = useGT();
  if (!("passage" in note)) return null;
  const marks = [
    note.standing === "speculated" ? gt("Supposed by the authors") : "",
    note.checked ? gt("Checked against the paper") : "",
  ].filter((mark) => mark !== "");
  if (!note.conditions && marks.length === 0) return null;
  return (
    <div className="space-y-1 text-muted-foreground">
      {note.conditions && (
        <p className="whitespace-pre-wrap wrap-anywhere">
          {gt("Conditions: {conditions}", { conditions: note.conditions })}
        </p>
      )}
      {marks.length > 0 && <p>{marks.join(" · ")}</p>}
    </div>
  );
}

/**
 * Changes what the researcher wrote on a saved note, or deletes the note. The excerpt itself is
 * evidence and cannot be edited here.
 */
export function NoteEditor({
  environmentId,
  projectId,
  note,
  onClose,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  note: ResearchNote;
  onClose: () => void;
}) {
  const gt = useGT();
  const update = useAtomCommand(projectEnvironment.researchUpdateNote, { reportFailure: false });
  const remove = useAtomCommand(projectEnvironment.researchDeleteNote, { reportFailure: false });
  const excerpt = "passage" in note ? note : null;
  const [comment, setComment] = useState(note.comment);
  const [conditions, setConditions] = useState(excerpt?.conditions ?? "");
  const [speculated, setSpeculated] = useState(excerpt?.standing === "speculated");
  const [checked, setChecked] = useState(excerpt?.checked === true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const target = { projectId, noteId: note.id, revision: note.revision };
  const run = async (change: "save" | "delete") => {
    if (busy) return;
    setBusy(true);
    setError("");
    const result =
      change === "delete"
        ? await remove({ environmentId, input: target })
        : await update({
            environmentId,
            input: {
              ...target,
              comment,
              ...(excerpt
                ? { conditions, standing: speculated ? "speculated" : "reported", checked }
                : {}),
            },
          });
    setBusy(false);
    // After a refusal too: the list then holds the note the refusal was about, and the draft stays.
    appAtomRegistry.refresh(
      projectEnvironment.researchList({ environmentId, input: { projectId } }),
    );
    if (result._tag === "Success") onClose();
    else if (!isAtomCommandInterrupted(result)) setError(formatResearchError(result.cause));
  };
  return (
    <div className="space-y-2">
      <Textarea
        aria-label={gt("My remark")}
        placeholder={gt("My remark")}
        maxLength={NOTE_COMMENT_MAX_LENGTH}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
      />
      {excerpt && (
        <>
          <Textarea
            aria-label={gt("Conditions")}
            placeholder={gt("Conditions")}
            maxLength={NOTE_CONDITIONS_MAX_LENGTH}
            value={conditions}
            onChange={(event) => setConditions(event.target.value)}
          />
          <label className="flex items-center gap-2">
            <Checkbox
              checked={speculated}
              disabled={busy}
              onCheckedChange={(value) => setSpeculated(value === true)}
            />
            {gt("Supposed by the authors")}
          </label>
          <label className="flex items-center gap-2">
            <Checkbox
              checked={checked}
              disabled={busy}
              onCheckedChange={(value) => setChecked(value === true)}
            />
            {gt("Checked against the paper")}
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button size="xs" disabled={busy} onClick={() => void run("save")}>
          {gt("Save")}
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={onClose}>
          {gt("Cancel")}
        </Button>
        <Button
          size="xs"
          variant="ghost-destructive"
          className="ms-auto"
          disabled={busy}
          onClick={() => (confirming ? void run("delete") : setConfirming(true))}
        >
          {confirming ? gt("Delete this note") : gt("Delete")}
        </Button>
      </div>
    </div>
  );
}
