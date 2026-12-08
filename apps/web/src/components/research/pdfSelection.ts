import type { PaperPassage } from "@t3tools/contracts";

export function selectedPassage(viewer: HTMLElement, paperId: string): PaperPassage | null {
  const selection = viewer.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const element =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  const layer = element?.closest<HTMLElement>("[data-pdf-text-layer]");
  if (!layer || !viewer.contains(layer) || !layer.contains(range.endContainer)) return null;
  const text = range.toString();
  if (!text.trim() || text.length > 8000) return null;
  const before = range.cloneRange();
  before.selectNodeContents(layer);
  before.setEnd(range.startContainer, range.startOffset);
  return { paperId, page: Number(layer.dataset.pdfPage), start: before.toString().length, text };
}

export function locatePassage(layer: HTMLElement, passage: PaperPassage): Range | null {
  const end = passage.start + passage.text.length;
  if (layer.textContent.slice(passage.start, end) !== passage.text) return null;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0);
    if (!started && passage.start < next) {
      range.setStart(node, passage.start - offset);
      started = true;
    }
    if (started && end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

const textLayerOf = (node: Node | null) =>
  (node?.nodeType === Node.ELEMENT_NODE
    ? (node as Element)
    : node?.parentElement
  )?.closest<HTMLElement>("[data-pdf-text-layer]") ?? null;

/**
 * Why a right-click in the reader cannot quote anything: the selection runs over two pages, or the
 * page has no text layer, as with a scanned page. Null when there is nothing to explain.
 */
export function unselectableText(
  viewer: HTMLElement,
  target: EventTarget | null,
): "across-pages" | "no-text" | null {
  const selection = viewer.ownerDocument.getSelection();
  if (selection && selection.rangeCount === 1 && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    const start = textLayerOf(range.startContainer);
    const end = textLayerOf(range.endContainer);
    if (start && end && start !== end && viewer.contains(start) && viewer.contains(end))
      return "across-pages";
    return null;
  }
  const layer = target instanceof Node ? textLayerOf(target) : null;
  return layer && viewer.contains(layer) && !layer.textContent.trim() ? "no-text" : null;
}
