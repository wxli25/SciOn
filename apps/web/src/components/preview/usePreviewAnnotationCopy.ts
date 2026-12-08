import type { DesktopPreviewAnnotationCopy } from "@t3tools/contracts";
import { useGT } from "gt-react";

/**
 * The annotation overlay's words in the app's language. The overlay is drawn inside the page being
 * annotated, which cannot read the catalog, so each pick carries them.
 */
export function usePreviewAnnotationCopy(): DesktopPreviewAnnotationCopy {
  const gt = useGT();
  return {
    select: gt("Select", { $context: "annotation tool, picks elements on a web page" }),
    selectHint: gt("Select parts of the page (V)"),
    region: gt("Region", { $context: "annotation tool, draws a rectangle on a web page" }),
    regionHint: gt("Draw a region, or select what is inside it (R)"),
    draw: gt("Draw", { $context: "drawing tool, freehand pen" }),
    drawHint: gt("Draw freehand (D)"),
    erase: gt("Erase", { $context: "drawing tool, removes a stroke" }),
    eraseHint: gt("Remove a mark (E)"),
    commentPlaceholder: gt("Ask about this, or add a note…"),
    attach: gt("Attach", { $context: "button, adds a web page annotation to the message draft" }),
    attachHint: gt("Add the annotation and its screenshot to your message (Enter)"),
    attachOrSendHint: gt(
      "Add the annotation and its screenshot to your message (Enter). Send right away with Ctrl+Enter or Cmd+Enter.",
    ),
    capturing: gt("Capturing…"),
    dragEditor: gt("Drag the annotation box"),
    voiceInput: gt("Voice input"),
    startVoice: gt("Start voice input"),
    openVoiceSettings: gt("Open voice settings"),
    cancelVoice: gt("Cancel voice input"),
    dismissVoiceError: gt("Dismiss voice input error"),
    finishVoice: gt("Finish voice input"),
    voiceBusy: gt("Voice input is busy"),
    skipCleanup: gt("Skip", { $context: "verb, skips cleaning up the transcript" }),
    skipCleanupHint: gt("Skip transcript cleanup"),
  };
}
