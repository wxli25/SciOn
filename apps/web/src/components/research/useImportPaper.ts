import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  PAPER_MAX_BYTES,
  type ProjectId,
  type ResearchPaper,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatResearchError } from "./researchErrors";
import { showPaper } from "./paperNavigation";

/** A PDF by its type or, when the system gives none, by its name. */
export function isPdfFile(file: File) {
  return file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
}

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });

export type PaperImportResult =
  | { readonly ok: true; readonly paper: ResearchPaper }
  | { readonly ok: false; readonly error: string };

/**
 * Adds a PDF to the subject's papers and opens it in the Papers panel. The Papers panel, the
 * composer's attachment menu and a file dropped on the window all import through here.
 */
export function useImportPaper() {
  const gt = useGT();
  const upload = useAtomCommand(projectEnvironment.researchImport, { reportFailure: false });
  return async (
    threadRef: ScopedThreadRef,
    projectId: ProjectId,
    file: File,
    options?: { readonly open?: () => boolean },
  ): Promise<PaperImportResult | null> => {
    if (file.size > PAPER_MAX_BYTES)
      return { ok: false, error: gt("Choose a PDF of 32 MiB or less.") };
    let data: string;
    try {
      data = await readBase64(file);
    } catch {
      return { ok: false, error: gt("Could not read the selected file.") };
    }
    const { environmentId, threadId } = threadRef;
    const title = file.name.trim().slice(0, 255) || gt("Untitled PDF");
    const result = await upload({ environmentId, input: { projectId, threadId, title, data } });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return null;
      return { ok: false, error: formatResearchError(result.cause) };
    }
    appAtomRegistry.refresh(
      projectEnvironment.researchList({ environmentId, input: { projectId } }),
    );
    if (options?.open?.() ?? true) showPaper(threadRef, projectId, result.value.id);
    return { ok: true, paper: result.value };
  };
}
