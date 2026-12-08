import { extractMarkdownLinkHrefs } from "@t3tools/shared/markdownLinks";
import { describe, expect, it } from "vite-plus/test";

import { holdSpacedFileLinks } from "./spacedFileLinks";

describe("holdSpacedFileLinks", () => {
  it("holds a file address with a space in angle brackets, so Markdown reads the link", () => {
    for (const address of [
      "D:\\My work\\课题\\outputs\\小结 v1：漂移.md",
      "D:/My work/课题/outputs/小结 v1：漂移.md",
      "C:\\Users\\Bob's PC\\outputs\\Summary v1.md:12",
      "/Users/me/My work/outputs/Summary v1.md#L4",
      "outputs/Summary v1.md",
    ]) {
      const written = `已写好 [小结](${address})，请看。`;
      expect(extractMarkdownLinkHrefs(written), address).toEqual([]);
      const held = holdSpacedFileLinks(written);
      expect(held, address).toBe(`已写好 [小结](<${address}>)，请看。`);
      expect(extractMarkdownLinkHrefs(held), address).toEqual([address]);
    }
  });

  it("holds each such link on a line and leaves the others as written", () => {
    expect(
      holdSpacedFileLinks(
        "- [a](D:\\My work\\a b.md) and [site](https://example.com/x) and [c](D:/My work/c d.csv)",
      ),
    ).toBe(
      "- [a](<D:\\My work\\a b.md>) and [site](https://example.com/x) and [c](<D:/My work/c d.csv>)",
    );
  });

  it("leaves everything else as written", () => {
    for (const written of [
      "",
      "No link here (just a note v1.2).",
      "[held](<D:\\My work\\a b.md>)",
      "[no space](D:\\work\\a.md)",
      '[titled](D:\\work\\a.md "My title.md")',
      "[web](https://example.com/my page.html)",
      "[words](see the notes v1.2)",
      "[folder](D:\\My work\\outputs)",
      "[nested](D:\\My work (old)\\a b.md)",
      "`[code](D:\\My work\\a b.md)`",
      "```md\n[code](D:\\My work\\a b.md)\n```",
      "~~~\n[code](D:\\My work\\a b.md)\n~~~\n",
      "[two\nlines](D:\\My work\\a\nb.md)",
      "[span](D:\\My `work a`\\b.md)",
      "[edge](D:\\My work\\a.md )",
    ]) {
      expect(holdSpacedFileLinks(written), written).toBe(written);
    }
  });

  it("reads a long line that never closes its link once", () => {
    // Reading it again from every space would not finish within the test's time.
    const written = "[a](" + "D:/x y/a.md ".repeat(50_000);
    expect(holdSpacedFileLinks(written)).toBe(written);
  });

  it("reads on after a code block closes", () => {
    expect(holdSpacedFileLinks("```\n[a](D:\\x y\\a.md)\n```\n[a](D:\\x y\\a.md)")).toBe(
      "```\n[a](D:\\x y\\a.md)\n```\n[a](<D:\\x y\\a.md>)",
    );
  });
});
