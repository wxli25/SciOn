/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Writes the file an agent would leave in the subject folder.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { answerWith, replayModelListed, TOOL_CALL } from "./research-papers.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

for (const language of ["en", "zh"] as const)
  test(
    `Open a file the agent made from the answer that names it (${language})`,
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
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Deliverable " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      await call((client) => replayModelListed(client, TOOL_CALL.model));
      const thread = await call((client) =>
        client["projects.openSubject"]({ projectId, preferredModel: TOOL_CALL }),
      );
      const { root } = await call((client) => client["research.background"]({ projectId }));

      // A short deliverable, where the subject background tells agents to save one. Its name has
      // a space, as the names agents choose often do.
      const name = label("Drift summary v1.md", "漂移小结 v1.md");
      const heading = label("Drift after recalibration", "重新校准后的漂移");
      const body = label("Signal drift fell from 0.8% to 0.3%.", "信号漂移从 0.8% 降到 0.3%。");
      const path = NodePath.join(root, "outputs", name);
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
      await NodeFSP.writeFile(path, `# ${heading}\n\n${body}\n`);

      await t3.open(thread);
      // The two ways agents link a file they wrote: Codex holds the path in angle brackets,
      // Claude Code writes it bare, which Markdown stops reading at the first space.
      const answers = [
        [label("Saved", "已保存"), `[${name}](<${path.replaceAll("\\", "/")}>)`],
        [label("Written", "已写好"), `[${name}](${path})`],
      ] as const;
      const answer = (marker: string) =>
        browser.locator('[data-message-role="assistant"]').filter({ hasText: marker + ": " });
      // One chip per answer, in the order the answers came.
      const chips = browser.locator('[data-message-role="assistant"] a.chat-markdown-file-link');
      const chip = (marker: string) => (marker === answers[0][0] ? chips.first() : chips.last());
      const toggle = screen.getByRole("button", {
        name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
      });
      const deliverable = screen.getByRole("heading", { name: heading });
      const openFrom = async (marker: string) => {
        // Closed first, so the file on the right is the one this answer opened.
        if ((await toggle.getAttribute("aria-pressed")) === "true") await toggle.click();
        await expect(deliverable).toHaveCount(0);
        await chip(marker).click();
      };

      for (const [index, [marker, link]] of answers.entries()) {
        await call((client) => answerWith(client, thread.threadId, `${marker}: ${link}`));
        await expect(chips).toHaveCount(index + 1);
        await expect(chip(marker)).toHaveText(name);
        // The whole link became the file's name: none of its address is left as text.
        await expect(answer(marker)).toHaveText(new RegExp(`${marker}: ${name}`));
        await expect(answer(marker)).not.toContainText("](");
      }

      await openFrom(answers[0][0]);
      // Markdown files open as source until the user asks for the rendered page, once.
      await screen
        .getByRole("button", label("Show rendered markdown", "显示渲染后的 Markdown"))
        .click();
      await expect(deliverable).toBeVisible();
      await expect(screen.getByText(body, { exact: true })).toBeVisible();
      await app.screenshot("research-deliverable-" + language);

      await openFrom(answers[1][0]);
      await expect(deliverable).toBeVisible();

      // The answers are part of the conversation: after a reload each still leads to the file.
      await browser.reload();
      await t3.open(thread);
      for (const [marker] of answers) {
        await openFrom(marker);
        await expect(deliverable).toBeVisible();
        await expect(screen.getByText(body, { exact: true })).toBeVisible();
      }
    },
  );
