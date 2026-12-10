import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import {
  RESEARCH_MEMORY_MAX_LENGTH,
  SUBJECT_DESCRIPTION_MAX_LENGTH,
  type ProjectId,
  type ResearchBackground,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { useQuietThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { formatResearchError, researchErrorText } from "./researchErrors";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

/** `id` is null while the entry is new. */
type MemoryDraft = { id: number | null; text: string };

export function MemoryPanel({
  projectId,
  threadRef,
}: {
  projectId: ProjectId;
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const background = useEnvironmentQuery(
    projectEnvironment.researchBackground({ environmentId, input: { projectId } }),
  );
  const saveDescription = useAtomCommand(projectEnvironment.researchSaveDescription, {
    reportFailure: false,
  });
  const saveMemory = useAtomCommand(projectEnvironment.researchSaveMemory, {
    reportFailure: false,
  });
  const [description, setDescription] = useState<string | null>(null);
  const [entry, setEntry] = useState<MemoryDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // What a save returned stands in for the loaded background until the next load arrives.
  const [saved, setSaved] = useState<{ at: number; value: ResearchBackground } | null>(null);
  const loaded = saved?.at === background.dataUpdatedAt ? saved.value : background.data;

  const { refresh } = background;
  const status = useQuietThreadShell(threadRef)?.latestRun?.status;
  const seenStatus = useRef(status);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reloads the background from the server when a run starts or ends; the agent can change the description and the memory during a turn
  useEffect(() => {
    if (seenStatus.current === status) return;
    seenStatus.current = status;
    refresh();
  }, [status, refresh]);

  const run = async <A,>(
    save: () => Promise<AtomCommandResult<A, unknown>>,
    apply: (value: A, current: ResearchBackground) => ResearchBackground,
    done: () => void,
  ) => {
    if (busy || !loaded) return;
    setBusy(true);
    setError("");
    // Written without try/finally, which React Compiler does not compile.
    const result = await save().catch(() => null);
    setBusy(false);
    if (result?._tag === "Success") {
      setSaved({ at: background.dataUpdatedAt, value: apply(result.value, loaded) });
      done();
    } else if (result) setError(formatResearchError(result.cause));
    // After a refused save too: it reloads what the refusal was about and keeps the draft.
    refresh();
  };
  const storeEntry = (draft: MemoryDraft, text: string) =>
    run(
      () =>
        saveMemory({
          environmentId,
          input: { projectId, text, ...(draft.id === null ? {} : { id: draft.id }) },
        }),
      (memory, current) => ({ ...current, memory }),
      () => setEntry(null),
    );

  const editor = entry && (
    <div className="space-y-2">
      <Textarea
        aria-label={gt("Memory entry")}
        autoFocus
        maxLength={RESEARCH_MEMORY_MAX_LENGTH}
        value={entry.text}
        onChange={(event) => setEntry({ ...entry, text: event.target.value })}
      />
      <div className="flex gap-2">
        <Button
          size="xs"
          disabled={busy || !entry.text.trim()}
          onClick={() => void storeEntry(entry, entry.text)}
        >
          {gt("Save")}
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEntry(null)}>
          {gt("Cancel")}
        </Button>
        {entry.id !== null && (
          <Button
            size="xs"
            variant="ghost-destructive"
            className="ms-auto"
            disabled={busy}
            onClick={() => void storeEntry(entry, "")}
          >
            {gt("Delete")}
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <section
      aria-label={gt("Memory", { $context: "research subject memory" })}
      className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-4 text-sm"
    >
      {(error || background.error) && (
        <p role="alert">{error || researchErrorText(background.error ?? "")}</p>
      )}
      {loaded && (
        <>
          <div className="space-y-2">
            <h3 className="font-medium">{gt("Subject description")}</h3>
            <Textarea
              aria-label={gt("Subject description")}
              maxLength={SUBJECT_DESCRIPTION_MAX_LENGTH}
              value={description ?? loaded.description}
              onChange={(event) => setDescription(event.target.value)}
            />
            {description !== null && description !== loaded.description && (
              <div className="flex gap-2">
                <Button
                  size="xs"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        saveDescription({
                          environmentId,
                          input: { projectId, description, previous: loaded.description },
                        }),
                      (written, current) => ({ ...current, description: written }),
                      () => setDescription(null),
                    )
                  }
                >
                  {gt("Save")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setDescription(null)}
                >
                  {gt("Cancel")}
                </Button>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <h3 className="font-medium">{gt("Folder")}</h3>
            <p className="text-muted-foreground wrap-anywhere select-text">{loaded.root}</p>
          </div>
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-medium">{gt("Long-term memory")}</h3>
              {entry === null && (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => setEntry({ id: null, text: "" })}
                >
                  {gt("Add")}
                </button>
              )}
            </div>
            {loaded.memory.length === 0 && entry === null && (
              <p className="text-muted-foreground">{gt("No memory yet.")}</p>
            )}
            {loaded.memory.map((item) =>
              entry?.id === item.id ? (
                <div key={item.id}>{editor}</div>
              ) : (
                <article key={item.id} className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">{item.text}</p>
                  <button
                    type="button"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    onClick={() => setEntry(item)}
                  >
                    {gt("Edit")}
                  </button>
                </article>
              ),
            )}
            {entry?.id === null && editor}
          </div>
        </>
      )}
    </section>
  );
}
