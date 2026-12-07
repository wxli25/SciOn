/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - A static fixture shared with the PDF parser test.
import * as NodeFSP from "node:fs/promises";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ProviderInstanceId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";
import { highlightedPassage, selectRepeatedPassage } from "./research-papers.ts";

type ScenarioBrowser = Parameters<Parameters<typeof test>[2]>[0]["browser"];
type Client = Effect.Success<ReturnType<typeof rpcClient>>;

// The replayed answer, apps/server/scripts/dev-replay/paper_answer_transcript.ndjson: a sentence
// with a passage linked beside it, one whose source stands on the next line, a list item whose
// source is the item after it, and one whose link names a passage the PDF does not contain.
const CITED = "Drift fell after the sensor was recalibrated.";
const SOURCE_BELOW = "The repeated run agrees with the first one.";
const SOURCE_ITEM = "The control run stayed flat.";
const MADE_UP = "No rerun of the baseline is reported.";

/** Drags the mouse across one sentence of an answer, as a reader would. */
async function selectSentence(browser: ScenarioBrowser, sentence: string) {
  const { from, to } = await browser.evaluate((quote: string) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent!.indexOf(quote);
      if (start < 0 || !node.parentElement!.closest("[data-assistant-citation-source]")) continue;
      node.parentElement!.scrollIntoView({ block: "center" });
      const character = (offset: number) => {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return range.getBoundingClientRect();
      };
      const first = character(start);
      const last = character(start + quote.length - 1);
      return {
        from: { x: first.left + 1, y: first.top + first.height / 2 },
        to: { x: last.right - 1, y: last.top + last.height / 2 },
      };
    }
    throw new Error("Missing sentence: " + quote);
  }, sentence);
  await browser.mouse.move(from.x, from.y);
  await browser.mouse.down();
  await browser.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
  await browser.mouse.move(to.x, to.y);
  await browser.mouse.up();
  expect(await browser.evaluate(() => getSelection()!.toString())).toBe(sentence);
}

/** The sentence the conversation marks after a note's link led back to it. */
function markedSentence(browser: ScenarioBrowser) {
  return browser.evaluate(() =>
    [...(CSS.highlights.get("t3-assistant-citation") ?? [])].map((range) =>
      (range as Range).toString(),
    ),
  );
}

for (const language of ["en", "zh"] as const)
  test(
    `Save a sentence of an answer as a note and return to its message (${language})`,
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
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
        "base64",
      );
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Answer notes " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      const paper = await call((client) =>
        client["research.import"]({ projectId, title: "Observations.pdf", data }),
      );
      // The recording is listed once the replay agent has been probed.
      await call((client) =>
        client.subscribeServerConfig({}).pipe(
          Stream.filter((event) =>
            (event.type === "snapshot"
              ? event.config.providers
              : event.type === "providerStatuses"
                ? event.payload.providers
                : []
            ).some(
              (provider) =>
                provider.instanceId === "devReplay" &&
                provider.models?.some((model) => model.slug === "paper-answer"),
            ),
          ),
          Stream.runHead,
          Effect.timeout("30 seconds"),
        ),
      );
      const thread = await call((client) =>
        client["projects.openSubject"]({
          projectId,
          preferredModel: {
            instanceId: ProviderInstanceId.make("devReplay"),
            model: "paper-answer",
          },
        }),
      );
      const notes = () =>
        call((client) => client["research.list"]({ projectId })).then((list) => list.notes);

      await t3.open(thread);
      // A subject opens on the saved default model, so the recording is chosen here.
      await browser.locator("[data-chat-provider-model-picker]").click();
      await browser.keyboard.type("Paper answer");
      await screen.getByRole("option", /^Paper answer/).click();
      await browser.keyboard.press("Escape");
      const composer = screen.getByRole("textbox").first();
      await composer.fill("What happened to the drift?");
      await composer.press("Enter");
      await expect(screen.getByText(MADE_UP, { exact: false })).toBeVisible();
      await expect(screen.getByRole("link", label("Go to page 2", "前往第 2 页"))).toHaveCount(4);

      const save = screen.getByRole("button", {
        name: label("Save as note", "记下来"),
        exact: true,
      });
      await selectSentence(browser, CITED);
      await expect(save).toBeVisible();
      await app.screenshot("research-answer-selection-" + language);
      await save.click();
      await expect(
        screen.getByText(label("Note saved", "摘记已保存"), { exact: true }),
      ).toBeVisible();
      await expect(save).toHaveCount(0);
      await selectSentence(browser, SOURCE_BELOW);
      await save.click();
      await expect.poll(() => notes().then((saved) => saved.length)).toBe(2);
      await selectSentence(browser, SOURCE_ITEM);
      await save.click();
      await expect.poll(() => notes().then((saved) => saved.length)).toBe(3);
      await selectSentence(browser, MADE_UP);
      await save.click();
      await expect.poll(() => notes().then((saved) => saved.length)).toBe(4);

      const passage = { paperId: paper.id, page: 2, text: "Signal drift decreased." };
      const stored = await notes();
      expect(
        stored.map((note) => ("answer" in note ? [note.answer.text, note.evidence] : null)),
      ).toEqual([
        [CITED, [{ ...passage, start: 46 }]],
        // "Source:" on its own line speaks for the sentence before it.
        [SOURCE_BELOW, [{ ...passage, start: 0 }]],
        // So does a list item that only names the source, for the other items of its list.
        [SOURCE_ITEM, [{ ...passage, start: 24, text: "Repeated observation:" }]],
        // A link to a passage the PDF does not contain is not kept as evidence.
        [MADE_UP, []],
      ]);
      const first = stored[0]!;
      if (!("answer" in first)) throw new Error("Expected a note saved from an answer");
      expect(first.answer.threadId).toBe(thread.threadId);
      expect(first.answer.model).toBe("paper-answer");
      expect(first.answer.agent).not.toBe("");
      const by = `${first.answer.agent} · ${first.answer.model}`;

      const openNotes = async () => {
        // The panel stays open across a reload.
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        await screen.getByRole("button", { name: label("Notes", "摘记"), exact: true }).click();
      };
      await openNotes();
      const saved = screen.getByRole("article");
      await expect(saved).toHaveText([
        new RegExp(CITED.replace(".", "\\.")),
        new RegExp(SOURCE_BELOW.replace(".", "\\.")),
        new RegExp(SOURCE_ITEM.replace(".", "\\.")),
        new RegExp(MADE_UP.replace(".", "\\.")),
      ]);
      const answerLink = { name: label(`Answer by ${by}`, `${by} 的回答`), exact: true };
      await expect(screen.getByRole("link", answerLink)).toHaveCount(4);
      await expect(
        screen.getByText(label("Cited in the answer", "回答里引用的原文"), { exact: true }),
      ).toHaveCount(3);
      await app.screenshot("research-answer-notes-" + language);

      // The note leads back to the sentence in the message it came from.
      await saved.first().getByRole("link", answerLink).click();
      await expect.poll(() => markedSentence(browser)).toEqual([CITED]);
      await app.screenshot("research-answer-note-source-" + language);

      // It can be quoted in the next message like any other part of an answer.
      await saved
        .last()
        .getByRole("button", { name: label("Cite", "引用"), exact: true })
        .click();
      await expect
        .poll(() =>
          browser.evaluate(
            () => document.querySelectorAll("[data-assistant-citation-chip]").length,
          ),
        )
        .toBe(1);

      // The notes survive a reload, and the evidence opens the PDF at the cited passage.
      await browser.reload();
      await t3.open(thread);
      await openNotes();
      await expect(saved).toHaveCount(4);
      await saved
        .nth(1)
        .getByRole("button", {
          name: label("Observations.pdf · p. 2", "Observations.pdf · 第 2 页"),
          exact: true,
        })
        .click();
      await expect
        .poll(() => highlightedPassage(browser))
        .toEqual(["2", 0, "Signal drift decreased."]);
    },
  );

test(
  "Save a sentence from a side chat and return to it in that side chat",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
      runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
    const data = await NodeFSP.readFile(
      new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    const { projectId } = await call((client) =>
      client["projects.createNew"]({ name: "Side chat notes", plainFolder: true }),
    );
    t3.trackProject(projectId);
    await call((client) =>
      client["research.import"]({ projectId, title: "Observations.pdf", data }),
    );
    const thread = await call((client) =>
      client["projects.openSubject"]({
        projectId,
        preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
      }),
    );
    await t3.open(thread);
    await screen.getByRole("button", { name: /^Toggle right panel/ }).click();
    await screen.getByRole("button", { name: "Papers", exact: true }).click();
    await screen.getByRole("button", { name: /Observations.pdf/ }).click();
    await expect
      .poll(() =>
        browser.evaluate(() => document.querySelector('[data-pdf-page="2"]')?.textContent ?? ""),
      )
      .toContain("Repeated observation");
    await selectRepeatedPassage(browser);
    await screen.getByText("Explain", { exact: true }).click();
    const side = screen.getByTestId("side-thread-pane");
    // The opening of the replayed explanation.
    const sentence = "The project has a single math module.";
    await expect(side.getByText(sentence, { exact: false })).toBeVisible();
    const sideThreadId = await side.getAttribute("data-side-chat-pane");
    expect(sideThreadId).toBeTruthy();

    await selectSentence(browser, sentence);
    await screen.getByRole("button", { name: "Save as note", exact: true }).click();
    const notes = () =>
      call((client) => client["research.list"]({ projectId })).then((list) => list.notes);
    await expect.poll(() => notes().then((saved) => saved.length)).toBe(1);
    const [note] = await notes();
    if (!note || !("answer" in note)) throw new Error("Expected a note saved from an answer");
    // The note belongs to the subject and remembers the side chat that said it.
    expect<string | null>(note.answer.threadId).toBe(sideThreadId);
    expect(note.answer.text).toBe(sentence);

    await screen.getByRole("button", "Add panel surface").click();
    await screen.getByRole("menuitem", { name: "Notes", exact: true }).click();
    await screen
      .getByRole("article")
      .getByRole("link", { name: /^Answer by / })
      .click();
    await expect.poll(() => markedSentence(browser)).toEqual([sentence]);
    await expect(side.getByText(sentence, { exact: false })).toBeVisible();
  },
);
