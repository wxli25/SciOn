// @effect-diagnostics nodeBuiltinImport:off - This test checks the file a comparison leaves on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { comparisonFileName, locateQuote, saveComparison } from "./ComparisonService.ts";
import { paperLibrary } from "./PaperLibrary.ts";

const fixture = (name: string) =>
  NodeFSP.readFile(new URL(`../../test/fixtures/research/${name}`, import.meta.url), "base64");

it("finds a quote whatever its whitespace and returns the page's own words", () => {
  const page = "Signal drift\ndecreased. Repeated";
  expect(locateQuote(page, "drift decreased.")).toEqual({ start: 7, text: "drift\ndecreased." });
  expect(locateQuote("Signaldrift fell", "Signal drift")).toEqual({
    start: 0,
    text: "Signaldrift",
  });
  expect(locateQuote(page, "drift increased")).toBeNull();
  expect(locateQuote(page, "  ")).toBeNull();
});

it("turns a title into a file name and refuses one that cannot be", () => {
  expect(comparisonFileName('漂移 对比: a/b "c"?')).toBe("漂移 对比 a b c.md");
  expect(comparisonFileName("Results v1. ")).toBe("Results v1.md");
  expect(() => comparisonFileName("???")).toThrow("file name");
  expect(() => comparisonFileName("NUL")).toThrow("file name");
});

it("saves a table only when every quote is on its page", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-comparison-"));
  const root = NodePath.join(temp, "subject");
  const other = NodePath.join(temp, "other");
  try {
    await Promise.all([NodeFSP.mkdir(root), NodeFSP.mkdir(other)]);
    const lib = paperLibrary(NodePath.join(temp, "app"));
    const observations = await lib.import(
      root,
      "Observations.pdf",
      await fixture("observations.pdf"),
    );
    const control = await lib.import(root, "Control_run.pdf", await fixture("control.pdf"));
    const elsewhere = await lib.import(other, "Elsewhere.pdf", await fixture("observations.pdf"));
    expect(elsewhere.id).toBe(observations.id);
    const table = (cells: Parameters<typeof saveComparison>[2]["rows"][number]["cells"]) => ({
      title: "Signal drift",
      language: "en" as const,
      columns: ["Drift after recalibration", "Sample size"],
      rows: [
        { paperId: observations.id, cells },
        {
          paperId: control.id,
          cells: [
            {
              value: "Stayed at 0.8 percent",
              page: 2,
              quote: "Signal drift stayed at 0.8 percent.",
            },
            { value: " " },
          ],
        },
      ],
    });
    const file = NodePath.join(root, "outputs", "Signal drift.md");

    // A made-up quote, a real quote on the wrong page and a value without a quote are all refused.
    const refused = await saveComparison(lib, root, {
      ...table([]),
      rows: [
        {
          paperId: observations.id,
          cells: [
            { value: "Increased", page: 2, quote: "Signal drift increased." },
            { value: "Twelve", page: 1, quote: "Signal drift decreased." },
          ],
        },
        { paperId: control.id, cells: [{ value: "Stable" }, { value: "", page: 9 }] },
        { paperId: "f".repeat(64), cells: [{ value: "" }, { value: "" }] },
      ],
    }).then(
      () => "saved",
      (error: Error) => error.message,
    );
    expect(refused).toContain("The comparison was not saved.");
    expect(refused).toContain(
      'Observations.pdf, "Drift after recalibration": the quote is not on page 2.',
    );
    expect(refused).toContain('Observations.pdf, "Sample size": the quote is not on page 1.');
    expect(refused).toContain('Control_run.pdf, "Drift after recalibration": give the page');
    expect(refused).toContain("Row 3: this paper is not linked to the subject.");
    await expect(NodeFSP.access(file)).rejects.toThrow();
    await expect(
      saveComparison(lib, root, table([{ value: "Decreased", page: 3, quote: "Signal drift" }])),
    ).rejects.toThrow("1 cells for 2 columns");
    await expect(
      saveComparison(lib, root, {
        ...table([{ value: "" }, { value: "" }]),
        rows: [{ paperId: observations.id, cells: [{ value: "" }, { value: "" }] }],
      }),
    ).rejects.toThrow("no cell has a value with a quote");
    await expect(
      saveComparison(
        lib,
        root,
        table([{ value: "Decreased", page: 3, quote: "x" }, { value: "" }]),
      ),
    ).rejects.toThrow("Page is outside this PDF.");

    const cells = [
      {
        value: "Decreased | twice",
        page: 2,
        quote: "Repeated observation:\nSignal  drift decreased.",
      },
      { value: "" },
    ];
    expect(await saveComparison(lib, root, table(cells))).toEqual({
      path: "outputs/Signal drift.md",
      cited: 2,
      notStated: 2,
    });
    const text = await NodeFSP.readFile(file, "utf8");
    expect(text.split("\n").slice(0, 9)).toEqual([
      "# Signal drift",
      "",
      "| Paper | Drift after recalibration | Sample size |",
      "| --- | --- | --- |",
      "| Observations.pdf | Decreased \\| twice[^1] | Not stated in the paper |",
      "| Control\\_run.pdf | Stayed at 0.8 percent[^2] | Not stated in the paper |",
      "",
      "[^1]: Observations.pdf · p. 2: “Repeated observation: Signal drift decreased.”",
      "[^2]: Control\\_run.pdf · p. 2: “Signal drift stayed at 0.8 percent.”",
    ]);
    // The block SciOn reads back keeps each paper's version, the page and the page's own words.
    expect(JSON.parse(/<!-- scion-comparison (.*) -->/.exec(text)![1]!)).toEqual({
      version: 1,
      columns: ["Drift after recalibration", "Sample size"],
      rows: [
        {
          paperId: observations.id,
          cells: [
            {
              value: "Decreased | twice",
              page: 2,
              start: 24,
              text: "Repeated observation: Signal drift decreased.",
            },
            null,
          ],
        },
        {
          paperId: control.id,
          cells: [
            {
              value: "Stayed at 0.8 percent",
              page: 2,
              start: 0,
              text: "Signal drift stayed at 0.8 percent.",
            },
            null,
          ],
        },
      ],
    });

    // The same title replaces the earlier table, in Chinese when asked.
    await saveComparison(lib, root, { ...table(cells), language: "zh" });
    const chinese = await NodeFSP.readFile(file, "utf8");
    expect(chinese).toContain("| 论文 | Drift after recalibration | Sample size |");
    expect(chinese).toContain("| Control\\_run.pdf | Stayed at 0.8 percent[^2] | 原文未说明 |");
    expect(chinese).toContain(
      "[^2]: Control\\_run.pdf · 第 2 页：“Signal drift stayed at 0.8 percent.”",
    );
    expect((await NodeFSP.readdir(NodePath.join(root, "outputs"))).length).toBe(1);

    // A file the user wrote under the same name is left alone.
    const own = NodePath.join(root, "outputs", "My table.md");
    await NodeFSP.writeFile(own, "# My table\n");
    await expect(saveComparison(lib, root, { ...table(cells), title: "My table" })).rejects.toThrow(
      "already exists",
    );
    expect(await NodeFSP.readFile(own, "utf8")).toBe("# My table\n");
    // A paper of another subject cannot be compared here.
    await expect(saveComparison(lib, other, table(cells))).rejects.toThrow("not linked");
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});
