/// <reference lib="dom" />
// Steps shared by the scenarios that read the research fixture PDF.
import type { test } from "./t3.ts";

type ScenarioBrowser = Parameters<Parameters<typeof test>[2]>[0]["browser"];

/** Selects the second "Signal drift decreased." on page 2 of the fixture PDF and opens its menu. */
export async function selectRepeatedPassage(browser: ScenarioBrowser) {
  await browser.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('[data-pdf-page="2"]')!;
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    const quote = "Signal drift decreased.";
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const start = node.textContent!.lastIndexOf(quote);
      if (start < 1) continue;
      layer.scrollIntoView();
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + quote.length);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      layer.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 440,
          clientY: 240,
        }),
      );
      return true;
    }
    throw new Error("Missing repeated passage");
  });
}

/** The passage the PDF reader marks as a source: its page, offset and text. */
export function highlightedPassage(browser: ScenarioBrowser) {
  return browser.evaluate(() => {
    const highlight = CSS.highlights.get("scion-paper-source");
    const range = highlight?.values().next().value as Range | undefined;
    if (!range) return null;
    const page = range.startContainer.parentElement?.closest<HTMLElement>("[data-pdf-page]");
    return [page?.dataset.pdfPage ?? null, range.startOffset, range.toString()];
  });
}
