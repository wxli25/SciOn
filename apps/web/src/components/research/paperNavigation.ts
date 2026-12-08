import { create } from "zustand";
import { useEffect, useRef } from "react";
import type {
  EnvironmentId,
  ThreadId,
  ScopedThreadRef,
  PaperPassage,
  ProjectId,
} from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { assistantCitationFromLocation } from "../../lib/assistantCitationNavigation";
import { useRightPanelStore } from "../../rightPanelStore";

type Reading = {
  projectId: ProjectId;
  paperId: string;
  passage?: PaperPassage;
  activation: number;
};
// The paper each conversation had open, so the Papers panel reopens it after a restart.
const OPEN_PAPERS_KEY = "scion:open-papers";
const MAX_OPEN_PAPERS = 200;
function readOpenPapers(): Record<string, Reading | undefined> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_PAPERS_KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    const byThread: Record<string, Reading> = {};
    for (const [key, value] of Object.entries(saved)) {
      const { projectId, paperId } = (value ?? {}) as Record<string, unknown>;
      if (typeof projectId === "string" && typeof paperId === "string")
        byThread[key] = { projectId: projectId as ProjectId, paperId, activation: 0 };
    }
    return byThread;
  } catch {
    return {};
  }
}
function writeOpenPapers(byThread: Record<string, Reading | undefined>) {
  const open = Object.entries(byThread)
    .flatMap(([key, reading]) =>
      reading ? [[key, { projectId: reading.projectId, paperId: reading.paperId }] as const] : [],
    )
    .slice(-MAX_OPEN_PAPERS);
  try {
    localStorage.setItem(OPEN_PAPERS_KEY, JSON.stringify(Object.fromEntries(open)));
  } catch {
    /* Without browser storage the panel opens on the paper list after a restart. */
  }
}
export const usePaperReader = create<{ byThread: Record<string, Reading | undefined> }>(() => ({
  byThread: readOpenPapers(),
}));
usePaperReader.subscribe((state, previous) => {
  if (state.byThread !== previous.byThread) writeOpenPapers(state.byThread);
});
export function showPaper(
  ref: ScopedThreadRef,
  projectId: ProjectId,
  paperId: string,
  passage?: PaperPassage,
) {
  const key = scopedThreadKey(ref);
  usePaperReader.setState((state) => ({
    byThread: {
      ...state.byThread,
      [key]: {
        projectId,
        paperId,
        ...(passage ? { passage } : {}),
        activation: (state.byThread[key]?.activation ?? 0) + 1,
      },
    },
  }));
  useRightPanelStore.getState().open(ref, "papers");
}
export function showPaperList(ref: ScopedThreadRef) {
  usePaperReader.setState((state) => ({
    byThread: { ...state.byThread, [scopedThreadKey(ref)]: undefined },
  }));
}
export function usePaperCitationRoute(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  href: string,
  activation: string,
) {
  const lastActivation = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Browser history and sent citation links activate the corresponding paper tab once per navigation.
  useEffect(() => {
    const cite = assistantCitationFromLocation(href);
    if (!cite?.paper || cite.environmentId !== environmentId || cite.threadId !== threadId) {
      lastActivation.current = null;
      return;
    }
    if (lastActivation.current === activation) return;
    lastActivation.current = activation;
    const { paper } = cite;
    showPaper(scopeThreadRef(environmentId, threadId), paper.projectId, paper.paperId, {
      paperId: paper.paperId,
      page: paper.page,
      start: cite.start,
      text: cite.text,
    });
  }, [environmentId, threadId, href, activation]);
}
