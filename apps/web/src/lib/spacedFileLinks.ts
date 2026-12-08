import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";

// Markdown ends a link's address at its first space unless angle brackets hold it. An agent that
// names a file it wrote under `D:\My work\outputs\Summary v1.md` often leaves them out, and the
// whole link then shows as the characters it was typed in.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CODE_SPAN = /(`+)[^`]*\1/g;
// Angle brackets and parentheses stay with Markdown, which reads them as an address already held
// and as nesting. An address never runs past its line.
const ADDRESS_END = /[<>()\r\n]/g;
// A file name's ending, with the line the link may point at.
const FILE_ENDING = /\.[\p{L}\p{N}_-]+(?::\d+(?::\d+|-\d+)?|#L\d+(?:C\d+|-L?\d+)?)?$/u;

function isSpacedFilePath(address: string): boolean {
  return (
    /[ \t]/.test(address) &&
    address.trim() === address &&
    /[\\/]/.test(address) &&
    FILE_ENDING.test(address) &&
    parseMarkdownFileLink(address) !== null
  );
}

/** `markdown` with each file link whose address holds a space put in angle brackets. */
export function holdSpacedFileLinks(markdown: string): string {
  if (!markdown.includes("](")) return markdown;
  let fence: string | undefined;
  let changed = false;
  const lines = markdown.split("\n").map((line) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (mark !== undefined && mark.startsWith(fence) && line.trim() === mark) fence = undefined;
      return line;
    }
    if (mark !== undefined) {
      fence = mark;
      return line;
    }
    if (!line.includes("](")) return line;
    // Blanked code spans keep every offset, and no address is found in them.
    const prose = line.replace(CODE_SPAN, (span) => " ".repeat(span.length));
    let held = "";
    let copied = 0;
    for (let at = prose.indexOf("]("); at !== -1; at = prose.indexOf("](", at + 2)) {
      const start = at + 2;
      ADDRESS_END.lastIndex = start;
      const end = ADDRESS_END.exec(prose)?.index ?? prose.length;
      const address = line.slice(start, end);
      if (prose[end] !== ")" || address !== prose.slice(start, end) || !isSpacedFilePath(address))
        continue;
      held += `${line.slice(copied, start)}<${address}>`;
      copied = end;
    }
    if (copied === 0) return line;
    changed = true;
    return held + line.slice(copied);
  });
  return changed ? lines.join("\n") : markdown;
}
