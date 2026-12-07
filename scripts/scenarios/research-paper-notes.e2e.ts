/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - A static fixture shared with the PDF parser test.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { startSecondServer } from "./second-server.ts";
import { prepareHome } from "./start-app.ts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type ScenarioBrowser = Parameters<Parameters<typeof test>[2]>[0]["browser"];

async function selectRepeatedPassage(browser: ScenarioBrowser) {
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

function highlightedPassage(browser: ScenarioBrowser) {
  return browser.evaluate(() => {
    const highlight = CSS.highlights.get("scion-paper-source");
    const range = highlight?.values().next().value as Range | undefined;
    if (!range) return null;
    const page = range.startContainer.parentElement?.closest<HTMLElement>("[data-pdf-page]");
    return [page?.dataset.pdfPage ?? null, range.startOffset, range.toString()];
  });
}

test(
  "Cite a PDF in the conversation, save a note, and reopen its exact source",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const thread = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl!);
        const project = yield* client["projects.createNew"]({
          name: "Paper-reading",
          plainFolder: true,
        });
        t3.trackProject(project.projectId);
        return yield* client["projects.openSubject"]({
          projectId: project.projectId,
          preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
        });
      }).pipe(Effect.scoped),
    );
    await t3.open(thread);
    const composer = screen.getByRole("textbox").first();
    await composer.fill("Check the baseline.");
    await composer.press("Home");
    await screen.getByRole("button", { name: /^Toggle right panel/ }).click();
    await screen.getByRole("button", { name: "Papers", exact: true }).click();
    await expect(screen.getByRole("button", "Import PDF")).toBeVisible();
    const data = await NodeFSP.readFile(
      new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    await browser.evaluate((encoded: string) => {
      const input = document.querySelector<HTMLInputElement>(
        'input[accept=".pdf,application/pdf"]',
      )!;
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], "Observations.pdf", {
          type: "application/pdf",
        }),
      );
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return null;
    }, data);
    await expect
      .poll(() =>
        browser.evaluate(() => document.querySelector('[data-pdf-page="2"]')?.textContent ?? ""),
      )
      .toContain("Repeated observation");
    await selectRepeatedPassage(browser);
    await screen.getByText("Cite", { exact: true }).click();
    await expect(screen.getByRole("link", "Go to page 2")).toBeVisible();
    await expect(composer).toContainText("Check the baseline.");
    expect(
      await browser.evaluate(() => {
        const row = document.querySelector("[data-assistant-citation-chip]")!;
        const range = document.createRange();
        range.selectNodeContents(row.closest('[contenteditable="true"]')!);
        range.setEndBefore(row);
        return range.toString();
      }),
    ).toBe("");
    await screen.getByRole("button", { name: "Save as note", exact: true }).click();
    await expect(screen.getByText("Note saved", { exact: true })).toBeVisible();
    await composer.press("End");
    await composer.press("Enter");
    await expect(screen.getByRole("link", "Go to page 2")).toBeVisible();
    await expect(composer.getByRole("link", "Go to page 2")).toHaveCount(0);
    await t3.open(thread);
    await expect(screen.getByRole("link", "Go to page 2")).toBeVisible();
    const add = screen.getByRole("button", "Add panel surface");
    const toggle = screen.getByRole("button", { name: /^Toggle right panel/ });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    await add.click();
    await screen.getByRole("menuitem", { name: "Notes", exact: true }).click();
    await expect(
      screen.getByRole("article").getByText("Check the baseline.", { exact: true }),
    ).toBeVisible();
    await screen.getByRole("button", "Observations.pdf · p. 2").click();
    const marked = () => highlightedPassage(browser);
    await expect.poll(marked).toEqual(["2", 46, "Signal drift decreased."]);
    await screen.getByRole("button", "Close Papers").click();
    await screen.getByRole("link", "Go to page 2").click();
    await expect.poll(marked).toEqual(["2", 46, "Signal drift decreased."]);
    await app.screenshot("research-paper-citation");
  },
);

test(
  "The project retains its PDF and cited note after a full server restart",
  WEB,
  async ({ app }) => {
    const home = await NodeFSP.mkdtemp(NodePath.join(T3_HOME, "paper-restart-"));
    await runPromise(prepareHome(home));
    const data = await NodeFSP.readFile(
      new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    const server = startSecondServer(app.baseUrl!, home);
    const setup = async () => {
      const { host } = await server.ready;
      return runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, host);
          const { projectId } = yield* client["projects.createNew"]({
            name: "Observations",
            plainFolder: true,
          });
          const paper = yield* client["research.import"]({
            projectId,
            title: "Observations.pdf",
            data,
          });
          const note = yield* client["research.saveNote"]({
            projectId,
            passage: { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." },
            comment: "Check the baseline.",
          });
          return { projectId, paper, note };
        }).pipe(Effect.scoped),
      );
    };
    const { projectId, paper, note } = await setup().finally(() => server.stop());
    const reopened = startSecondServer(app.baseUrl!, home);
    try {
      const { host } = await reopened.ready;
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, host);
          expect(yield* client["research.list"]({ projectId })).toEqual({
            papers: [{ ...paper, available: true }],
            notes: [note],
          });
          expect(yield* client["research.read"]({ projectId, paperId: paper.id })).toBe(data);
        }).pipe(Effect.scoped),
      );
    } finally {
      await reopened.stop();
    }
  },
);

for (const language of ["en", "zh"] as const)
  test(
    `Explain a PDF passage in a side chat without sending the main draft (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      if (chinese)
        await browser.addInitScript(() => {
          localStorage.setItem(
            "t3code:client-settings:v1",
            JSON.stringify({ language: "zh", researchOutputLanguage: "en" }),
          );
        });
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
        "base64",
      );
      const thread = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const project = yield* client["projects.createNew"]({
            name: "Explain observations",
            plainFolder: true,
          });
          t3.trackProject(project.projectId);
          yield* client["research.import"]({
            projectId: project.projectId,
            title: "Observations.pdf",
            data,
          });
          return yield* client["projects.openSubject"]({
            projectId: project.projectId,
            preferredModel: {
              instanceId: ProviderInstanceId.make("devReplay"),
              model: "multi-turn",
            },
          });
        }).pipe(Effect.scoped),
      );
      await t3.open(thread);
      const main = screen.getByRole("textbox").first();
      await main.fill("Unsent main question.");
      await screen
        .getByRole("button", { name: chinese ? /^切换右侧面板/ : /^Toggle right panel/ })
        .click();
      await screen.getByRole("button", { name: chinese ? "论文" : "Papers", exact: true }).click();
      await screen.getByRole("button", { name: /Observations.pdf/ }).click();
      await expect
        .poll(() =>
          browser.evaluate(() => document.querySelector('[data-pdf-page="2"]')?.textContent ?? ""),
        )
        .toContain("Repeated observation");
      await selectRepeatedPassage(browser);
      await screen.getByText(chinese ? "解释" : "Explain", { exact: true }).click();
      const side = screen.getByTestId("side-thread-pane");
      await expect(
        side
          .getByText(chinese ? "解释这段原文。" : "Explain this passage.", { exact: false })
          .first(),
      ).toBeVisible();
      const sources = side.getByRole("link", chinese ? "前往第 2 页" : "Go to page 2");
      await expect(sources).toHaveCount(2);
      const sideThreadId = await side.getAttribute("data-side-chat-pane");
      expect(sideThreadId).toBeTruthy();
      const followup = side.getByRole("textbox");
      await followup.fill("Which conditions are reported?");
      await followup.press("Enter");
      await expect(side.getByText("Which conditions are reported?", { exact: true })).toBeVisible();
      await sources.last().click();
      await expect
        .poll(() => highlightedPassage(browser))
        .toEqual(["2", 46, "Signal drift decreased."]);
      await expect(main).toContainText("Unsent main question.");
      const parent = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const branch = yield* client["orchestration.getThreadProjection"]({
            threadId: ThreadId.make(sideThreadId!),
          });
          const questions = branch.messages.filter((m) => m.role === "user").map((m) => m.text);
          expect(questions[0]).toContain("&explainIn=en");
          expect(questions[1]).toBe("Which conditions are reported?");
          return yield* client["orchestration.getThreadProjection"]({ threadId: thread.threadId });
        }).pipe(Effect.scoped),
      );
      expect(parent.messages).toHaveLength(0);
    },
  );

for (const language of ["en", "zh"] as const)
  test(
    `Cite a saved note in the next message and return to its source (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      if (chinese)
        await browser.addInitScript(() => {
          localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
        });
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
        "base64",
      );
      const { thread, note } = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const { projectId } = yield* client["projects.createNew"]({
            name: "Cite saved notes",
            plainFolder: true,
          });
          t3.trackProject(projectId);
          const paper = yield* client["research.import"]({
            projectId,
            title: "Observations.pdf",
            data,
          });
          const note = yield* client["research.saveNote"]({
            projectId,
            passage: { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." },
            comment: "Check the baseline.",
          });
          const thread = yield* client["projects.openSubject"]({
            projectId,
            preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
          });
          return { thread, note };
        }).pipe(Effect.scoped),
      );
      await t3.open(thread);
      const composer = screen.getByRole("textbox").first();
      await composer.fill("Does this still hold?");
      await composer.press("Home");
      await screen
        .getByRole("button", { name: chinese ? /^切换右侧面板/ : /^Toggle right panel/ })
        .click();
      await screen.getByRole("button", { name: chinese ? "摘记" : "Notes", exact: true }).click();
      const saved = screen.getByRole("article");
      await expect(saved.getByText("Signal drift decreased.", { exact: true })).toBeVisible();
      await saved.getByRole("button", { name: chinese ? "引用" : "Cite", exact: true }).click();
      // The note lands at the caret with its remark, and the typed question stays after it.
      const source = chinese ? "前往第 2 页" : "Go to page 2";
      await expect(composer.getByRole("link", source)).toContainText("Check the baseline.");
      await expect(composer).toContainText("Does this still hold?");
      await expect(
        composer.getByRole("button", { name: chinese ? "记下来" : "Save as note", exact: true }),
      ).toHaveCount(0);
      await app.screenshot("research-note-cited-" + language);
      await composer.press("End");
      await composer.press("Enter");
      const sent = screen.getByRole("link", source);
      await expect(composer.getByRole("link", source)).toHaveCount(0);
      await expect(sent).toContainText(
        chinese ? "摘记 · Observations.pdf · 第 2 页" : "Note · Observations.pdf · p. 2",
      );
      const question = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const { messages } = yield* client["orchestration.getThreadProjection"]({
            threadId: thread.threadId,
          });
          return messages.find((message) => message.role === "user")!.text;
        }).pipe(Effect.scoped),
      );
      expect(question).toContain("note=" + note.id);
      expect(question).toContain("comment=Check+the+baseline.");
      expect(question.endsWith("Does this still hold?")).toBe(true);
      // Reopening the conversation keeps the sent note clickable back to the saved sentence.
      await t3.open(thread);
      await screen.getByRole("link", source).click();
      await expect
        .poll(() => highlightedPassage(browser))
        .toEqual(["2", 46, "Signal drift decreased."]);
      await app.screenshot("research-note-citation-" + language);
    },
  );
