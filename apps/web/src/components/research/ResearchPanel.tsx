import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type AssistantCitation,
  type PaperCitation,
  type PaperPassage,
  type ProjectId,
  type ResearchNote,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { withAssistantCitationComment } from "@t3tools/shared/assistantCitations";
import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { researchErrorText } from "./researchErrors";
import { useImportPaper } from "./useImportPaper";
import { projectEnvironment } from "../../state/projects";
import { useCitationSourceLinkProps } from "../chat/AssistantCitationChip";
import { MemoryPanel } from "./MemoryPanel";
import { NoteEditor, NoteRemarks } from "./NoteEditor";
import { LinkNoteMenu, NoteSubjects } from "./NoteSubjects";
import { refreshNotes } from "./refreshNotes";
import { PaperReader } from "./PaperReader";
import { showPaper, usePaperReader } from "./paperNavigation";
import { msg, useMessages } from "gt-react";
import { BookOpen, NotebookPen, Brain, type LucideIcon } from "lucide-react";
import type { ResearchPanelKind } from "~/rightPanelStore";

export const researchPanels = {
  papers: { label: msg("Papers"), empty: msg("No papers in this subject yet."), icon: BookOpen },
  notes: { label: msg("Notes"), empty: msg("No notes in this subject yet."), icon: NotebookPen },
  memory: {
    label: msg("Memory", { $context: "research subject memory" }),
    empty: msg("No memory yet."),
    icon: Brain,
  },
} satisfies Record<ResearchPanelKind, { label: string; empty: string; icon: LucideIcon }>;

function EmptyPanel({ kind }: { kind: ResearchPanelKind }) {
  const messages = useMessages();
  const panel = researchPanels[kind];
  return (
    <section
      aria-label={messages(panel.label)}
      className="flex flex-1 items-center justify-center p-6"
    >
      <p className="text-center text-sm text-muted-foreground">{messages(panel.empty)}</p>
    </section>
  );
}

/** Opens the conversation at the message a note's sentence was saved from. */
function AnswerSource({ citation, label }: { citation: AssistantCitation; label: string }) {
  return (
    <Link {...useCitationSourceLinkProps(citation)} className="min-w-0 text-start underline">
      {label}
    </Link>
  );
}

type Props = {
  kind: ResearchPanelKind;
  projectId: ProjectId | undefined;
  threadRef: ScopedThreadRef;
  onExplain?: ((citation: PaperCitation) => Promise<boolean>) | undefined;
  onCite: (citation: AssistantCitation) => boolean;
};
export function ResearchPanel(props: Props) {
  if (!props.projectId) return <EmptyPanel kind={props.kind} />;
  if (props.kind === "memory")
    return <MemoryPanel projectId={props.projectId} threadRef={props.threadRef} />;
  return <MaterialsPanel {...props} projectId={props.projectId} />;
}
function MaterialsPanel({
  kind,
  projectId,
  threadRef,
  onCite,
  onExplain,
}: Props & { projectId: ProjectId }) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const materials = useEnvironmentQuery(
    projectEnvironment.researchList({ environmentId, input: { projectId } }),
  );
  const status = useQuietThreadShell(threadRef)?.latestRun?.status;
  const seenStatus = useRef(status);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reloads the papers and notes from the server when a run starts or ends; the agent can change a note during a turn
  useEffect(() => {
    if (seenStatus.current === status) return;
    seenStatus.current = status;
    refreshNotes(environmentId, projectId);
  }, [status, environmentId, projectId]);
  const importPaper = useImportPaper();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** The note whose remarks are open for editing. */
  const [editing, setEditing] = useState<string | null>(null);
  const reading = usePaperReader((state) => state.byThread[scopedThreadKey(threadRef)]);
  const current =
    reading?.projectId === projectId
      ? materials.data?.papers.find((p) => p.id === reading.paperId)
      : undefined;
  const importFile = async (file: File) => {
    if (busy) return;
    setError("");
    setBusy(true);
    const result = await importPaper(threadRef, projectId, file, {
      open: () => input.current !== null,
    }).catch(() => ({ ok: false as const, error: gt("Could not read the selected file.") }));
    setBusy(false);
    if (result && !result.ok) setError(result.error);
  };
  if (kind === "papers" && current?.available && reading)
    return (
      <PaperReader
        key={reading.activation}
        paper={current}
        passage={reading.passage}
        threadRef={threadRef}
        projectId={projectId}
        onCite={onCite}
        onExplain={onExplain}
      />
    );
  const papers = materials.data?.papers ?? [];
  const notes = materials.data?.notes ?? [];
  const cite = gt("Cite", { $context: "verb, button that quotes the selected text" });
  /** A passage of a linked paper, as a link that opens its page with the passage marked. */
  const passageLink = (passage: PaperPassage) => {
    const paper = papers.find((p) => p.id === passage.paperId);
    return (
      <button
        type="button"
        disabled={!paper?.available}
        className="min-w-0 text-start underline"
        onClick={() => showPaper(threadRef, projectId, passage.paperId, passage)}
      >
        {gt("{title} · p. {page}", {
          title: paper?.title ?? gt("Missing paper"),
          page: String(passage.page),
        })}
      </button>
    );
  };
  /** A note's remarks, or the form that changes them. */
  const remarks = (note: ResearchNote) =>
    editing === note.id ? (
      <NoteEditor
        environmentId={environmentId}
        projectId={projectId}
        note={note}
        onClose={() => setEditing(null)}
      />
    ) : (
      <>
        {note.comment && <p className="whitespace-pre-wrap">{note.comment}</p>}
        <NoteRemarks note={note} />
        <NoteSubjects environmentId={environmentId} projectId={projectId} note={note} />
      </>
    );
  const editButton = (note: ResearchNote) =>
    editing !== note.id && (
      <>
        <LinkNoteMenu environmentId={environmentId} projectId={projectId} note={note} />
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => setEditing(note.id)}
        >
          {gt("Edit")}
        </button>
      </>
    );
  return (
    <section
      className="flex min-h-0 flex-1 flex-col overflow-auto"
      aria-label={kind === "papers" ? gt("Papers") : gt("Notes")}
    >
      {kind === "papers" && (
        <div className="flex items-center border-b px-3 py-2">
          <button
            type="button"
            disabled={busy}
            className="rounded border px-3 py-1 text-sm"
            onClick={() => input.current?.click()}
          >
            {busy ? gt("Importing…") : gt("Import PDF")}
          </button>
          <input
            ref={input}
            hidden
            type="file"
            accept=".pdf,application/pdf"
            aria-label={gt("Import PDF")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importFile(file);
            }}
          />
        </div>
      )}
      {(error || materials.error) && (
        <p role="alert" className="p-3 text-sm">
          {error || researchErrorText(materials.error ?? "")}
        </p>
      )}
      {materials.data && (kind === "papers" ? papers.length === 0 : notes.length === 0) && (
        <EmptyPanel kind={kind} />
      )}
      {kind === "papers"
        ? papers.map((paper) => (
            <div key={paper.id} className="border-b px-3 py-3 text-sm">
              <button
                type="button"
                disabled={!paper.available}
                onClick={() => showPaper(threadRef, projectId, paper.id)}
                className="text-start"
              >
                {paper.title}
              </button>
              {!paper.available && (
                <p className="text-muted-foreground">
                  {gt("Original missing. Import the same PDF to restore it.")}
                </p>
              )}
            </div>
          ))
        : notes.map((note) => {
            if (!("passage" in note)) {
              // The agent's own words: the source is its message, the papers it cited come after.
              const { agent, model, ...selection } = note.answer;
              const answer = { version: 1 as const, environmentId, ...selection };
              return (
                <article key={note.id} className="space-y-2 border-b px-4 py-3 text-sm">
                  <blockquote className="border-s-2 ps-2 whitespace-pre-wrap text-muted-foreground">
                    {note.answer.text}
                  </blockquote>
                  {remarks(note)}
                  <div className="flex items-baseline justify-between gap-3">
                    <AnswerSource
                      citation={answer}
                      label={
                        agent
                          ? gt("Answer by {agent}", {
                              agent: model ? `${agent} · ${model}` : agent,
                            })
                          : gt("Assistant answer")
                      }
                    />
                    <span className="flex shrink-0 gap-3">
                      {editButton(note)}
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => onCite(withAssistantCitationComment(answer, note.comment))}
                      >
                        {cite}
                      </button>
                    </span>
                  </div>
                  {note.evidence.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-muted-foreground">{gt("Cited in the answer")}</p>
                      {note.evidence.map((passage) => (
                        <div
                          key={`${passage.paperId}:${passage.page}:${passage.start}:${passage.text.length}`}
                        >
                          {passageLink(passage)}
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            }
            const paper = papers.find((p) => p.id === note.passage.paperId);
            return (
              <article key={note.id} className="space-y-2 border-b px-4 py-3 text-sm">
                <blockquote className="border-s-2 ps-2 text-muted-foreground">
                  {note.passage.text}
                </blockquote>
                {remarks(note)}
                <div className="flex items-baseline justify-between gap-3">
                  {passageLink(note.passage)}
                  <span className="flex shrink-0 gap-3">
                    {editButton(note)}
                    {paper && (
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          // The saved excerpt stays citable while its original PDF is missing.
                          onCite(
                            withAssistantCitationComment(
                              {
                                version: 1,
                                environmentId,
                                threadId: threadRef.threadId,
                                paper: {
                                  projectId,
                                  paperId: paper.id,
                                  page: note.passage.page,
                                  title: paper.title,
                                },
                                noteId: note.id,
                                text: note.passage.text,
                                start: note.passage.start,
                                end: note.passage.start + note.passage.text.length,
                                prefix: "",
                                suffix: "",
                              },
                              note.comment,
                            ),
                          )
                        }
                      >
                        {cite}
                      </button>
                    )}
                  </span>
                </div>
              </article>
            );
          })}
    </section>
  );
}
