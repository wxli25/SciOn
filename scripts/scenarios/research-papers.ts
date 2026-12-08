/// <reference lib="dom" />
// Steps shared by the scenarios that read the research fixture PDF.
import { CommandId, MessageId, ProviderInstanceId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { type rpcClient, type test, uuid } from "./t3.ts";

type ScenarioBrowser = Parameters<Parameters<typeof test>[2]>[0]["browser"];
type Client = Effect.Success<ReturnType<typeof rpcClient>>;

/**
 * The replay agent's "Tool call" model does what a message directs, as the conversation: it calls
 * the server tool the message names, or answers in the words the message gives.
 */
export const TOOL_CALL = { instanceId: ProviderInstanceId.make("devReplay"), model: "tool-call" };

const direct = Effect.fn("researchScenario.direct")(function* (
  client: Client,
  threadId: ThreadId,
  text: string,
) {
  yield* client["orchestration.dispatchCommand"]({
    type: "message.dispatch",
    commandId: CommandId.make(yield* uuid),
    createdBy: "user",
    creationSource: "web",
    messageId: MessageId.make(yield* uuid),
    threadId,
    text,
    attachments: [],
    modelSelection: TOOL_CALL,
    dispatchMode: { type: "start_immediately" },
  });
});

/** Has the replay agent of a conversation call a server tool with these arguments. */
export const callTool = (client: Client, threadId: ThreadId, tool: string, args: object) =>
  direct(client, threadId, `call ${tool} ${JSON.stringify(args)}`);

/** Has the replay agent of a conversation answer in exactly these words. */
export const answerWith = (client: Client, threadId: ThreadId, words: string) =>
  direct(client, threadId, `say ${JSON.stringify(words)}`);

/** Waits until the replay agent lists `model`; its models appear once it has been probed. */
export const replayModelListed = (client: Client, model: string) =>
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
          provider.models?.some((listed) => listed.slug === model),
      ),
    ),
    Stream.runHead,
    Effect.timeout("30 seconds"),
  );

/** Selects the second "Signal drift decreased." on page 2 of the fixture PDF and opens its menu. */
export async function selectRepeatedPassage(browser: ScenarioBrowser) {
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

/** The passage the PDF reader marks as a source: its page, offset and text. */
export function highlightedPassage(browser: ScenarioBrowser) {
  return browser.evaluate(() => {
    const highlight = CSS.highlights.get("scion-paper-source");
    const range = highlight?.values().next().value as Range | undefined;
    if (!range) return null;
    const page = range.startContainer.parentElement?.closest<HTMLElement>("[data-pdf-page]");
    return [page?.dataset.pdfPage ?? null, range.startOffset, range.toString()];
  });
}
