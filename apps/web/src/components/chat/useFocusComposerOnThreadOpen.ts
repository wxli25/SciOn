import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

/** Restores thread focus, landing the caret a frame after composer entry. */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  focusComposer: () => void,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the composer once the thread's view has entered the DOM
  useEffect(() => {
    if (!threadRef || !enabled || !root) return;
    const frame = window.requestAnimationFrame(() => {
      // Double-clicking a sidebar row opens its thread and its rename field in one gesture.
      if (document.activeElement?.matches("[data-sidebar-row] input")) return;
      focusComposer();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [threadRef, root, enabled, focusComposer]);
}
