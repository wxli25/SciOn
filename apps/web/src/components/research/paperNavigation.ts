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
export const usePaperReader = create<{ byThread: Record<string, Reading | undefined> }>(() => ({
  byThread: {},
}));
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
