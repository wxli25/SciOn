/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Reads the fixture PDFs and the table the server leaves in the subject folder.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AssistantCitation } from "@t3tools/contracts";
import { formatAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { T3_HOME } from "../e2e.config.ts";
import { callTool, highlightedPassage, replayModelListed, TOOL_CALL } from "./research-papers.ts";
import { environmentId, rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

const citation = Schema.decodeSync(AssistantCitation);

const fixture = (name: string) =>
  NodeFSP.readFile(
    new URL(`../../apps/server/test/fixtures/research/${name}`, import.meta.url),
    "base64",
  );

interface SavedCell {
  readonly page: number;
  readonly start: number;
  readonly text: string;
}

/**
 * The chart an agent following the subject background draws: every bar is a row of the saved
 * table, with the table's value and unit. Under it stands the paper and page of its footnote,
 * linked to the quoted words the way research_read_page links a source.
 */
function chartOfTable(
  markdown: string,
  metric: string,
  link: (paperId: string, title: string, cell: SavedCell) => string,
) {
  const sources = new Map(
    [...markdown.matchAll(/^\[\^(\d+)\]: (.+?)(?:: |：)“/gm)].map((note) => [note[1], note[2]]),
  );
  const saved = JSON.parse(/<!-- scion-comparison (.*) -->/.exec(markdown)![1]!) as {
    rows: ReadonlyArray<{ paperId: string; cells: ReadonlyArray<SavedCell> }>;
  };
  const bars = [...markdown.matchAll(/^\| (.+?) \| ([\d.]+)(%)\[\^(\d+)\] \|$/gm)].map(
    ([, paper, value, unit, note], row) => ({
      paper,
      value: Number(value),
      unit,
      source: sources.get(note),
      href: link(saved.rows[row]!.paperId, paper!, saved.rows[row]!.cells[0]!),
    }),
  );
  const largest = Math.max(...bars.map((bar) => bar.value));
  return [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    ".row{margin:12px 0}.bar{height:18px;border-radius:4px;background:var(--chart-1)}",
    ".source{font-size:12px;color:var(--muted-foreground)}",
    "</style></head><body>",
    `<p id="metric">${metric} (${bars[0]?.unit})</p>`,
    ...bars.map(
      (bar) =>
        `<div class="row"><div>${bar.paper}: <b>${bar.value}${bar.unit}</b></div>` +
        `<div class="bar" style="width:${(bar.value / largest) * 100}%"></div>` +
        `<a class="source" href="${bar.href.replaceAll("&", "&amp;")}">${bar.source}</a></div>`,
    ),
    "</body></html>",
  ].join("");
}

for (const language of ["en", "zh"] as const)
  test(
    `Draw one metric of a saved comparison in the same conversation (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      const label = (english: string, translated: string) => (chinese ? translated : english);
      if (chinese)
        await browser.addInitScript(() => {
          try {
            localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
          } catch {
            // The chart's sandboxed frame runs this too and has no storage.
          }
        });
      const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
        runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Chart " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      const [control, treated] = await Promise.all(
        [
          ["Control run.pdf", "control.pdf"],
          ["Treated run.pdf", "treated.pdf"],
        ].map(async ([title, file]) => {
          const data = await fixture(file!);
          return call((client) => client["research.import"]({ projectId, title: title!, data }));
        }),
      );
      await call((client) => replayModelListed(client, TOOL_CALL.model));
      const thread = await call((client) =>
        client["projects.openSubject"]({ projectId, preferredModel: TOOL_CALL }),
      );
      const { root } = await call((client) => client["research.background"]({ projectId }));
      const tool = (name: string, args: object) =>
        call((client) => callTool(client, thread.threadId, name, args));

      await t3.open(thread);
      // The smallest comparison: one metric that both papers state with a number.
      const title = label("Drift by run", "各次运行的漂移");
      const metric = label("Signal drift", "信号漂移");
      await tool("research_save_comparison", {
        title,
        language,
        columns: [metric],
        rows: [
          {
            paperId: control!.id,
            cells: [{ value: "0.8%", page: 2, quote: "Signal drift stayed at 0.8 percent." }],
          },
          {
            paperId: treated!.id,
            cells: [
              {
                value: "0.3%",
                page: 2,
                quote: "Signal drift fell to 0.3 percent after recalibration.",
              },
            ],
          },
        ],
      });
      await expect(
        screen.getByText(`"path":"outputs/${title}.md"`, { exact: false }).last(),
      ).toBeVisible();
      const table = await NodeFSP.readFile(NodePath.join(root, "outputs", title + ".md"), "utf8");
      const source = (paper: string) => paper + label(" · p. 2", " · 第 2 页");
      expect(table).toContain("| Control run.pdf | 0.8%[^1] |");
      expect(table).toContain("| Treated run.pdf | 0.3%[^2] |");
      expect(table).toContain(`[^1]: ${source("Control run.pdf")}`);
      expect(table).toContain(`[^2]: ${source("Treated run.pdf")}`);

      // Asked for in the chat, the chart appears in that conversation, above the reply.
      const environment = await runPromise(environmentId(app.baseUrl!));
      const html = chartOfTable(table, metric, (paperId, paperTitle, cell) =>
        formatAssistantCitationHref(
          citation({
            version: 1,
            environmentId: environment,
            threadId: thread.threadId,
            paper: { projectId, paperId, page: cell.page, title: paperTitle },
            text: cell.text,
            start: cell.start,
            end: cell.start + cell.text.length,
            prefix: "",
            suffix: "",
          }),
        ),
      );
      await tool("html_render", { html, title: metric, height: 200 });
      const chart = browser.frameLocator(`iframe[title="${metric}"]`);
      const drawn = async () => {
        // Value, unit and source of every bar are those of the table.
        await expect(chart.locator("#metric")).toHaveText(`${metric} (%)`);
        await expect(chart.locator(".row")).toHaveText([
          `Control run.pdf: 0.8% ${source("Control run.pdf")}`,
          `Treated run.pdf: 0.3% ${source("Treated run.pdf")}`,
        ]);
        await expect(chart.locator(".bar")).toHaveCount(2);
      };
      await drawn();
      await expect(screen.getByText("html_render answered:", { exact: false })).toBeVisible();
      await app.screenshot("research-chart-" + language);

      // The source under a value opens the paper at the words the table quotes.
      await chart.getByRole("link", { name: source("Treated run.pdf") }).click();
      await expect
        .poll(() => highlightedPassage(browser))
        .toEqual(["2", 0, "Signal drift fell to 0.3 percent after recalibration."]);
      await drawn();
      await app.screenshot("research-chart-source-" + language);

      // The chart is part of the conversation: it is drawn again after a reload.
      await browser.reload();
      await t3.open(thread);
      await drawn();
    },
  );
