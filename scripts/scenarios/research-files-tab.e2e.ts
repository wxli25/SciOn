/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Reads the fixture PDF and writes the file an agent would leave in the subject folder.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { answerWith, callTool, replayModelListed, TOOL_CALL } from "./research-papers.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

for (const language of ["en", "zh"] as const)
  test(
    `Find a subject's deliverables and comparisons under outputs in the Files tab (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      const label = (english: string, translated: string) => (chinese ? translated : english);
      if (chinese)
        await browser.addInitScript(() => {
          try {
            localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
          } catch {
            // A sandboxed frame runs this too and has no storage.
          }
        });
      const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
        runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
      const subject = async (name: string) => {
        const { projectId } = await call((client) =>
          client["projects.createNew"]({ name, plainFolder: true }),
        );
        t3.trackProject(projectId);
        const { root } = await call((client) => client["research.background"]({ projectId }));
        return { projectId, root };
      };
      const write = async (root: string, name: string, heading: string, body: string) => {
        const path = NodePath.join(root, "outputs", name);
        await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
        await NodeFSP.writeFile(path, `# ${heading}\n\n${body}\n`);
        return path;
      };

      const { projectId, root } = await subject("Files " + language);
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/control.pdf", import.meta.url),
        "base64",
      );
      const paper = await call((client) =>
        client["research.import"]({ projectId, title: "Control run.pdf", data }),
      );
      await call((client) => replayModelListed(client, TOOL_CALL.model));
      const thread = await call((client) =>
        client["projects.openSubject"]({ projectId, preferredModel: TOOL_CALL }),
      );
      await t3.open(thread);

      // What the conversation leaves in the subject folder: a comparison the agent saved, and a
      // deliverable it wrote and named in its answer.
      const metric = label("Signal drift", "信号漂移");
      const saveTable = async (title: string) => {
        await call((client) =>
          callTool(client, thread.threadId, "research_save_comparison", {
            title,
            language,
            columns: [metric],
            rows: [
              {
                paperId: paper.id,
                cells: [{ value: "0.8%", page: 2, quote: "Signal drift stayed at 0.8 percent." }],
              },
            ],
          }),
        );
        await expect(
          screen.getByText(`"path":"outputs/${title}.md"`, { exact: false }).last(),
        ).toBeVisible();
        return `outputs/${title}.md`;
      };
      const table = await saveTable(label("Drift by run", "各次运行的漂移"));
      const name = label("Drift summary v1.md", "漂移小结 v1.md");
      const heading = label("Drift after recalibration", "重新校准后的漂移");
      const body = label("Signal drift fell from 0.8% to 0.3%.", "信号漂移从 0.8% 降到 0.3%。");
      const path = await write(root, name, heading, body);
      await call((client) => answerWith(client, thread.threadId, `[${name}](<${path}>)`));
      const chip = browser.locator('[data-message-role="assistant"] a.chat-markdown-file-link');
      await expect(chip).toHaveText(name);

      // The file tree renders in shadow roots that locators do not reach.
      const tree = () =>
        browser.evaluate(() => {
          const rows: string[] = [];
          for (const host of document.querySelectorAll("*"))
            for (const row of host.shadowRoot?.querySelectorAll<HTMLElement>("[data-item-path]") ??
              [])
              rows.push(row.dataset.itemPath!);
          return rows;
        });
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
      /** The panel's tabs by name, the one in front marked. */
      const tabs = () =>
        browser.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("[data-active-tab]")].map(
            (tab) => (tab.dataset.activeTab === "true" ? "> " : "") + tab.textContent!.trim(),
          ),
        );
      const filesTab = async () => {
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        await screen.getByRole("button", label("Add panel surface", "添加面板")).click();
        await screen.getByRole("menuitem", { name: chinese ? /^文件/ : /^Files/ }).click();
        await expect.poll(tabs).toContain("> " + label("Files", "文件"));
      };
      /** Goes into outputs/ in the tree and opens one of its files. */
      const openUnderOutputs = async (file: string) => {
        if (!(await tree()).includes(file)) await expect.poll(() => treeRow("outputs/")).toBe(true);
        await expect.poll(() => treeRow(file)).toBe(true);
      };
      const deliverable = screen.getByRole("heading", { name: heading });
      const rows = screen.getByRole("row");
      const tableShown = async () => {
        await expect(rows).toHaveText([
          new RegExp(label("Paper", "论文") + ".*" + metric),
          /Control run\.pdf.*0\.8%/,
        ]);
        await expect(
          screen.getByText("“Signal drift stayed at 0.8 percent.”", { exact: false }),
        ).toBeVisible();
      };

      // From the Files tab into outputs/: the deliverable and the comparison both open as pages.
      await filesTab();
      await expect.poll(tree).toContain("outputs/");
      await openUnderOutputs(`outputs/${name}`);
      await expect(deliverable).toBeVisible();
      await expect(screen.getByText(body, { exact: true })).toBeVisible();
      await expect.poll(tabs).toEqual(["> " + name]);
      await openUnderOutputs(table);
      await tableShown();
      await app.screenshot("research-files-" + language);

      // The chip in the answer leads to the file the tree opened, in the tab it already has.
      await chip.click();
      await expect(deliverable).toBeVisible();
      await expect
        .poll(() => tabs().then((open) => open.toSorted()))
        .toEqual(["> " + name, table.slice("outputs/".length)].toSorted());

      // A file the agent saves while the tree is in view appears there by itself.
      const later = await saveTable(label("Drift again", "再看漂移"));
      await expect.poll(tree).toContain(later);

      // The files belong to the subject folder: they open again after a reload.
      await browser.reload();
      await t3.open(thread);
      await filesTab();
      await openUnderOutputs(table);
      await tableShown();
      await openUnderOutputs(`outputs/${name}`);
      await expect(deliverable).toBeVisible();

      // No agent is needed to read them: a subject whose conversation never started one opens
      // its files the same way.
      const quiet = await subject("Quiet " + language);
      const note = label("Reading plan", "阅读计划");
      await write(quiet.root, "Plan.md", note, body);
      const idle = await call((client) =>
        client["projects.openSubject"]({ projectId: quiet.projectId, preferredModel: TOOL_CALL }),
      );
      await t3.open(idle);
      await filesTab();
      await openUnderOutputs("outputs/Plan.md");
      await expect(screen.getByRole("heading", { name: note })).toBeVisible();
      await expect.poll(tabs).toEqual(["> Plan.md"]);
    },
  );
