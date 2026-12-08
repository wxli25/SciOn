import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from "react";
import { useGT } from "gt-react";
import {
  type AssistantCitation,
  type PaperCitation,
  type PaperPassage,
  type ProjectId,
  type ResearchPaper,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ArrowLeft } from "lucide-react";
import { readLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { projectEnvironment } from "../../state/projects";
import { useSavePaperNote } from "./useSavePaperNote";
import { researchErrorText } from "./researchErrors";
import { locatePassage, selectedPassage, unselectableText } from "./pdfSelection";
import { showPaperList } from "./paperNavigation";
import type { PdfViewState } from "../files/PdfViewer";

const PdfViewer = lazy(() => import("../files/PdfViewer"));
function viewKey(ref: ScopedThreadRef, project: ProjectId, paper: string) {
  return JSON.stringify(["scion:pdf-position", ref.environmentId, project, paper]);
}
const START: PdfViewState = { page: 0, offset: 0, zoom: null, left: 0 };
/** Where the reader left this paper: its page, the scroll within it and the zoom. */
function readView(key: string): PdfViewState {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    // Earlier versions kept the page number alone.
    if (typeof saved === "number") return { ...START, page: saved };
    if (!saved || typeof saved !== "object") return START;
    const { page, offset, zoom, left } = saved as Record<string, unknown>;
    const count = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
    return {
      page: Number.isSafeInteger(page) ? count(page) : 0,
      offset: count(offset),
      zoom: typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0 ? zoom : null,
      left: count(left),
    };
  } catch {
    return START;
  }
}
/** Scrolling reports every frame; the place is written once it settles and when the paper closes. */
function viewRecorder(key: string) {
  let pending: PdfViewState | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    try {
      localStorage.setItem(key, JSON.stringify(pending));
    } catch {
      /* The reader also works without persistent browser storage. */
    }
    pending = null;
  };
  return {
    flush,
    record: (view: PdfViewState) => {
      pending = view;
      timer ??= setTimeout(flush, 400);
    },
  };
}
function PaperDocument({
  data,
  paper,
  projectId,
  threadRef,
  passage,
  onCite,
  onExplain,
}: ReaderProps & { data: string }) {
  const gt = useGT();
  const save = useSavePaperNote();
  const viewer = useRef<HTMLDivElement>(null);
  const key = viewKey(threadRef, projectId, paper.id);
  // A passage opens at its page; otherwise the paper opens where it was left.
  const [initialView] = useState<PdfViewState>(() => {
    if (passage) return { ...START, page: Math.min(paper.pages - 1, passage.page - 1) };
    const view = readView(key);
    return view.page < paper.pages ? view : START;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- PDF.js virtualizes text layers; restore the precise range once its target page is painted.
  useEffect(() => {
    const element = viewer.current;
    if (!element || !passage || !CSS.highlights) return;
    const name = "scion-paper-source";
    let last: Highlight | null = null;
    let revealed = false;
    const mark = () => {
      const layer = element.querySelector<HTMLElement>(`[data-pdf-page="${passage.page}"]`);
      const range = layer && locatePassage(layer, passage);
      if (range) {
        last = new Highlight(range);
        CSS.highlights.set(name, last);
        if (!revealed) {
          const rect = range.getBoundingClientRect();
          if (rect.height > 0) {
            const frame = element.getBoundingClientRect();
            if (rect.top < frame.top || rect.bottom > frame.bottom) {
              range.startContainer.parentElement?.scrollIntoView({
                block: "center",
                inline: "nearest",
              });
            }
            revealed = true;
          }
        }
      }
    };
    const observer = new MutationObserver(mark);
    observer.observe(element, { childList: true, subtree: true });
    mark();
    return () => {
      observer.disconnect();
      if (CSS.highlights.get(name) === last) CSS.highlights.delete(name);
    };
  }, [passage]);
  const contextMenu = async (event: MouseEvent<HTMLDivElement>) => {
    const selected = selectedPassage(event.currentTarget, paper.id);
    const api = readLocalApi();
    if (!api) return;
    if (!selected) {
      const reason = unselectableText(event.currentTarget, event.target);
      if (!reason) return;
      event.preventDefault();
      event.stopPropagation();
      await api.contextMenu.show(
        [
          {
            id: "none",
            disabled: true,
            label:
              reason === "no-text"
                ? gt("This page has no text to select")
                : gt("Select text within one page"),
          },
        ],
        { x: event.clientX, y: event.clientY },
      );
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const source: PaperCitation = {
      version: 1,
      environmentId: threadRef.environmentId,
      threadId: threadRef.threadId,
      paper: { projectId, paperId: paper.id, page: selected.page, title: paper.title },
      text: selected.text,
      start: selected.start,
      end: selected.start + selected.text.length,
      prefix: "",
      suffix: "",
    };
    const result = await api.contextMenu.show(
      [
        ...(onExplain ? [{ id: "explain", label: gt("Explain") }] : []),
        {
          id: "cite",
          label: gt("Cite", { $context: "verb, button that quotes the selected text" }),
        },
        { id: "note", label: gt("Save as note") },
      ],
      { x: event.clientX, y: event.clientY },
    );
    if (!viewer.current) return;
    if (result === "explain") await onExplain?.(source);
    if (result === "cite") onCite(source);
    if (result === "note") await save(source, "");
  };
  const [recorder] = useState(() => viewRecorder(key));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Writes the last reported place when the reader closes.
  useEffect(() => recorder.flush, [recorder]);
  return (
    <div ref={viewer} className="flex min-h-0 flex-1 flex-col" onContextMenu={contextMenu}>
      <Suspense fallback={null}>
        <PdfViewer
          src={paper.id}
          sourceBase64={data}
          title={paper.title}
          initialView={initialView}
          onViewChange={recorder.record}
        />
      </Suspense>
    </div>
  );
}
type ReaderProps = {
  paper: ResearchPaper;
  projectId: ProjectId;
  threadRef: ScopedThreadRef;
  passage?: PaperPassage | undefined;
  onExplain?: ((citation: PaperCitation) => Promise<boolean>) | undefined;
  onCite: (cite: AssistantCitation) => boolean;
};
export function PaperReader(props: ReaderProps) {
  const gt = useGT();
  const content = useEnvironmentQuery(
    projectEnvironment.researchRead({
      environmentId: props.threadRef.environmentId,
      input: { projectId: props.projectId, paperId: props.paper.id },
    }),
  );
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b px-3 py-2 text-sm">
        <button
          type="button"
          aria-label={gt("Back to papers")}
          onClick={() => showPaperList(props.threadRef)}
        >
          <ArrowLeft className="size-4" />
        </button>
        <span className="truncate">{props.paper.title}</span>
      </div>
      {content.error && (
        <p role="alert" className="p-3 text-sm">
          {researchErrorText(content.error)}
        </p>
      )}
      {content.data && <PaperDocument {...props} data={content.data} />}
    </section>
  );
}
