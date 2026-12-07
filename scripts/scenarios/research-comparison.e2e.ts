/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Reads the fixture PDFs and the table the server leaves in the subject folder.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { CommandId, MessageId, ProviderInstanceId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { replayModelListed } from "./research-papers.ts";
import { rpcClient, runPromise, test, uuid, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

// The replay agent's "Tool call" model calls the server tool a message names, as the conversation.
const REPLAY = { instanceId: ProviderInstanceId.make("devReplay"), model: "tool-call" };
const fixture = (name: string) =>
  NodeFSP.readFile(
    new URL(`../../apps/server/test/fixtures/research/${name}`, import.meta.url),
    "base64",
  );

for (const language of ["en", "zh"] as const)
  test(
    `Save a comparison whose quotes match the papers and preview it in Files (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      const label = (english: string, translated: string) => (chinese ? translated : english);
      if (chinese)
        await browser.addInitScript(() => {
          localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
        });
      const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
        runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Comparison " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      const [observations, control] = await Promise.all(
        [
          ["Observations.pdf", "observations.pdf"],
          ["Control run.pdf", "control.pdf"],
        ].map(async ([title, file]) => {
          const data = await fixture(file!);
          return call((client) => client["research.import"]({ projectId, title: title!, data }));
        }),
      );
      await call((client) => replayModelListed(client, REPLAY.model));
      const thread = await call((client) =>
        client["projects.openSubject"]({ projectId, preferredModel: REPLAY }),
      );
      const { root } = await call((client) => client["research.background"]({ projectId }));

      // A title with a space, and Chinese in the Chinese run, is the file's name as written.
      const title = label("Signal drift", "信号漂移 对比");
      const file = NodePath.join(root, "outputs", title + ".md");
      const decreased = label("Decreased", "下降");
      const missing = label("Not stated in the paper", "原文未说明");
      const table = (quote: string, page: number) => ({
        title,
        language,
        columns: [
          label("Drift after recalibration", "校准后的漂移"),
          label("Sample size", "样本量"),
        ],
        rows: [
          { paperId: observations!.id, cells: [{ value: decreased, page, quote }, { value: "" }] },
          {
            paperId: control!.id,
            cells: [
              { value: "0.8%", page: 2, quote: "Signal drift stayed at 0.8 percent." },
              { value: "" },
            ],
          },
        ],
      });
      const ask = (comparison: object) => {
        const text = "call research_save_comparison " + JSON.stringify(comparison);
        return call((client) =>
          Effect.gen(function* () {
            yield* client["orchestration.dispatchCommand"]({
              type: "message.dispatch",
              commandId: CommandId.make(yield* uuid),
              createdBy: "user",
              creationSource: "web",
              messageId: MessageId.make(yield* uuid),
              threadId: thread.threadId,
              text,
              attachments: [],
              modelSelection: REPLAY,
              dispatchMode: { type: "start_immediately" },
            });
          }),
        );
      };
      const saved = () =>
        NodeFSP.readFile(file, "utf8").then(
          (text) => text,
          () => null,
        );

      await t3.open(thread);
      // A made-up quote and a real quote on the wrong page are refused, and nothing is written.
      await ask(table("Signal drift increased.", 2));
      await expect(
        screen.getByText("the quote is not on page 2.", { exact: false }).last(),
      ).toBeVisible();
      await ask(table("Signal drift decreased.", 1));
      await expect(
        screen.getByText("the quote is not on page 1.", { exact: false }).last(),
      ).toBeVisible();
      expect(await saved()).toBeNull();

      await ask(table("Repeated observation: Signal drift decreased.", 2));
      await expect(
        screen.getByText(`"path":"outputs/${title}.md"`, { exact: false }).last(),
      ).toBeVisible();
      const text = (await saved())!;
      expect(text).toContain(`| Observations.pdf | ${decreased}[^1] | ${missing} |`);
      expect(text).toContain(`| Control run.pdf | 0.8%[^2] | ${missing} |`);
      expect(text).toContain(
        label(
          "[^1]: Observations.pdf · p. 2: “Repeated observation: Signal drift decreased.”",
          "[^1]: Observations.pdf · 第 2 页：“Repeated observation: Signal drift decreased.”",
        ),
      );

      // The file tree renders in shadow roots that locators do not reach.
      const treeRow = (path: string) =>
        browser.evaluate((path) => {
          for (const host of document.querySelectorAll("*")) {
            const row = host.shadowRoot?.querySelector<HTMLElement>(`[data-item-path="${path}"]`);
            if (row) {
              row.click();
              return true;
            }
          }
          return false;
        }, path);
      const openTable = async () => {
        // The panel and its Files tab stay open across a reload.
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        const files = screen.getByRole("button", { name: label("Files", "文件"), exact: true });
        if ((await files.count()) === 0) {
          await screen.getByRole("button", label("Add panel surface", "添加面板")).click();
          await screen.getByRole("menuitem", { name: chinese ? /^文件/ : /^Files/ }).click();
        } else await files.click();
        if (!(await treeRow(`outputs/${title}.md`))) {
          await expect.poll(() => treeRow("outputs/")).toBe(true);
          await expect.poll(() => treeRow(`outputs/${title}.md`)).toBe(true);
        }
      };
      await openTable();
      await screen
        .getByRole("button", label("Show rendered markdown", "显示渲染后的 Markdown"))
        .click();
      const rows = screen.getByRole("row");
      await expect(rows).toHaveText([
        new RegExp(label("Paper", "论文") + ".*" + label("Sample size", "样本量")),
        new RegExp(`Observations\\.pdf.*${decreased}.*${missing}`),
        new RegExp(`Control run\\.pdf.*0\\.8%.*${missing}`),
      ]);
      // Each finding is followed by the paper, page and words it rests on.
      await expect(
        screen.getByText("“Repeated observation: Signal drift decreased.”", { exact: false }),
      ).toBeVisible();
      await expect(
        screen.getByText("“Signal drift stayed at 0.8 percent.”", { exact: false }),
      ).toBeVisible();
      await expect(screen.getByText("scion-comparison", { exact: false })).toHaveCount(0);
      await app.screenshot("research-comparison-" + language);

      // The table is a file of the subject: it is there again after a reload.
      await browser.reload();
      await t3.open(thread);
      await openTable();
      await expect(rows).toHaveCount(3);
      await expect(
        screen.getByText("“Signal drift stayed at 0.8 percent.”", { exact: false }),
      ).toBeVisible();
    },
  );
