// @effect-diagnostics nodeBuiltinImport:off - The table is a local file researchers also open outside SciOn.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { PaperId, PositiveInt, type ResearchPaper } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  atomicWrite,
  readOptional,
  safeEntry,
  serialize,
  type paperLibrary,
} from "./PaperLibrary.ts";

const Label = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(120));

/**
 * A comparison as an agent hands it over: one row per paper, one cell per column. The limits keep
 * the table small enough to check by eye.
 */
export const ComparisonInput = Schema.Struct({
  title: Label.annotate({ description: "Names the table and its file." }),
  language: Schema.Literals(["en", "zh"]).annotate({
    description: "zh when the user writes in Chinese, otherwise en. Sets the fixed labels.",
  }),
  columns: Schema.Array(Label)
    .check(Schema.isMinLength(1), Schema.isMaxLength(8))
    .annotate({ description: "What is compared, one name per column." }),
  rows: Schema.Array(
    Schema.Struct({
      paperId: PaperId,
      cells: Schema.Array(
        Schema.Struct({
          value: Schema.String.check(Schema.isMaxLength(400)).annotate({
            description: "What the paper states. Empty when the paper does not say.",
          }),
          page: Schema.optional(PositiveInt),
          quote: Schema.optional(
            Schema.String.check(Schema.isMaxLength(1000)).annotate({
              description: "Words copied from that page which support the value.",
            }),
          ),
        }),
      ).annotate({ description: "One cell per column, in the order of columns." }),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type ComparisonInput = typeof ComparisonInput.Type;

const LABELS = {
  en: {
    paper: "Paper",
    missing: "Not stated in the paper",
    source: (title: string, page: number, quote: string) => `${title} · p. ${page}: “${quote}”`,
  },
  zh: {
    paper: "论文",
    missing: "原文未说明",
    source: (title: string, page: number, quote: string) => `${title} · 第 ${page} 页：“${quote}”`,
  },
};

/** Opens the block SciOn reads back; a file in outputs/ without it was not saved here. */
const MARKER = "<!-- scion-comparison ";

/**
 * Where a quote sits on a page. Agents reflow the text they copy, so whitespace is not compared;
 * the returned text is the page's own.
 */
export function locateQuote(page: string, quote: string) {
  const needle = quote.replace(/\s+/g, "");
  if (!needle) return null;
  const positions: number[] = [];
  let compact = "";
  for (let index = 0; index < page.length; index++) {
    if (/\s/.test(page[index]!)) continue;
    positions.push(index);
    compact += page[index];
  }
  const found = compact.indexOf(needle);
  if (found < 0) return null;
  const start = positions[found]!;
  return { start, text: page.slice(start, positions[found + needle.length - 1]! + 1) };
}

/** A title as a file name that Windows, macOS and Linux accept. Chinese and spaces stay. */
export function comparisonFileName(title: string) {
  const name = Array.from(
    title
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, 80)
    .join("")
    .replace(/[. ]+$/, "");
  if (!name || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name))
    throw new Error("Give the comparison a title that can be a file name.");
  return name + ".md";
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** Paper titles and quotes are shown as written, so their Markdown characters are escaped. */
const literal = (text: string) => oneLine(text).replace(/[\\`*_[\]<|$~]/g, "\\$&");

/** A finding with the page it was found on and the page's own words, from `start`. */
interface Cell {
  readonly value: string;
  readonly page: number;
  readonly start: number;
  readonly text: string;
}

function render(
  input: ComparisonInput,
  rows: ReadonlyArray<{ paper: ResearchPaper; cells: ReadonlyArray<Cell | null> }>,
) {
  const labels = LABELS[input.language];
  const sources: string[] = [];
  const lines = rows.map(({ paper, cells }) => {
    const title = literal(paper.title);
    const shown = cells.map((cell) => {
      if (!cell) return labels.missing;
      sources.push(
        `[^${sources.length + 1}]: ${labels.source(title, cell.page, literal(cell.text))}`,
      );
      // The value is the agent's Markdown; only the column separator has to be escaped.
      return `${oneLine(cell.value).replaceAll("|", "\\|")}[^${sources.length}]`;
    });
    return `| ${[title, ...shown].join(" | ")} |`;
  });
  const columns = [labels.paper, ...input.columns.map(literal)];
  // Each cell keeps the paper's version, page and exact words for SciOn to open later.
  const record = JSON.stringify({
    version: 1,
    columns: input.columns,
    rows: rows.map(({ paper, cells }) => ({ paperId: paper.id, cells })),
  }).replace(/[<>]/g, (bracket) => (bracket === "<" ? "\\u003c" : "\\u003e"));
  return [
    `# ${literal(input.title)}`,
    "",
    `| ${columns.join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...lines,
    "",
    ...sources,
    "",
    `${MARKER}${record} -->`,
    "",
  ].join("\n");
}

/**
 * Saves a comparison table as outputs/<title>.md. Every cell with a finding must quote the page
 * that supports it, and nothing is written unless each quote is found on its page. An empty cell
 * is written as "not stated in the paper".
 */
export async function saveComparison(
  library: Pick<ReturnType<typeof paperLibrary>, "list" | "pageText">,
  root: string,
  input: ComparisonInput,
) {
  const file = comparisonFileName(input.title);
  const problems: string[] = [];
  if (new Set(input.columns.map(oneLine)).size !== input.columns.length)
    problems.push("Give every column a different name.");
  if (new Set(input.rows.map((row) => row.paperId)).size !== input.rows.length)
    problems.push("List each paper once.");
  const papers = new Map((await library.list(root)).papers.map((paper) => [paper.id, paper]));
  const pages = new Map<string, Promise<string>>();
  const pageText = (paperId: string, page: number) => {
    const key = `${paperId}:${page}`;
    const known = pages.get(key);
    if (known) return known;
    const text = library.pageText(root, paperId, page).then((result) => result.text);
    pages.set(key, text);
    return text;
  };
  const rows: Array<{ paper: ResearchPaper; cells: Array<Cell | null> }> = [];
  for (const [index, row] of input.rows.entries()) {
    const paper = papers.get(row.paperId);
    if (!paper) {
      problems.push(
        `Row ${index + 1}: this paper is not linked to the subject. List the papers with research_list_papers.`,
      );
      continue;
    }
    if (row.cells.length !== input.columns.length) {
      problems.push(
        `${paper.title}: ${row.cells.length} cells for ${input.columns.length} columns.`,
      );
      continue;
    }
    const cells: Array<Cell | null> = [];
    for (const [column, cell] of row.cells.entries()) {
      const where = `${paper.title}, "${input.columns[column]}"`;
      const value = cell.value.trim();
      const quote = cell.quote?.trim();
      if (!value) {
        cells.push(null);
      } else if (cell.page === undefined || !quote) {
        problems.push(
          `${where}: give the page and a quote for this value, or leave the value empty when the paper does not say.`,
        );
      } else {
        const page = cell.page;
        const found = await pageText(paper.id, page).then(
          (text) => locateQuote(text, quote) ?? `the quote is not on page ${page}.`,
          (error: unknown) => (error instanceof Error ? error.message : "the page was not read."),
        );
        if (typeof found === "string") problems.push(`${where}: ${found}`);
        else cells.push({ value, page, ...found });
      }
    }
    rows.push({ paper, cells });
  }
  if (problems.length > 0)
    throw new Error(
      [
        "The comparison was not saved.",
        ...problems.slice(0, 12),
        ...(problems.length > 12 ? [`(${problems.length - 12} more.)`] : []),
        "Read the pages again with research_read_page and copy each quote from the page.",
      ].join("\n"),
    );
  const cited = rows.flatMap((row) => row.cells).filter((cell) => cell !== null).length;
  if (cited === 0)
    throw new Error("The comparison was not saved: no cell has a value with a quote.");
  const outputs = NodePath.join(root, "outputs");
  const target = NodePath.join(outputs, file);
  return serialize(root, async () => {
    await safeEntry(outputs, true);
    const existing = await readOptional(target);
    if (existing !== null && !existing.includes(MARKER))
      throw new Error(
        `outputs/${file} already exists and is not a comparison saved here. Choose another title.`,
      );
    await NodeFSP.mkdir(outputs, { recursive: true });
    await atomicWrite(target, render(input, rows));
    return {
      path: "outputs/" + file,
      cited,
      notStated: rows.length * input.columns.length - cited,
    };
  });
}
