import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import {
  type ComposerContextClipboardFragment,
  type ComposerContextId,
  EnvironmentId,
  type TerminalContextRecord,
  ThreadId,
} from "@t3tools/contracts";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { importPastedComposerText, readPastedComposerClipboard } from "./composerInlineTokenPaste";

const thread = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};
const clipboard = (data: Record<string, string>) =>
  readPastedComposerClipboard({ getData: (type) => data[type] ?? "" });
const chip = (title: string) =>
  `[${title}](t3-context://v1/thread/${threadContextRecord(thread, title).contextId})`;

/** Imports every record it is offered, as the composer does for a thread its agent can read. */
const importAll =
  (imported: Array<ComposerContextClipboardFragment>) =>
  (fragment: ComposerContextClipboardFragment) => {
    imported.push(fragment);
    return new Map(fragment.records.map((record) => [record.contextId, record.contextId]));
  };

describe("importPastedComposerText", () => {
  it("pastes a copied thread link back as the chip it was copied from", () => {
    const target = threadChipCopyTarget(thread, "Fix the login flow");
    const imported: Array<ComposerContextClipboardFragment> = [];
    const text = importPastedComposerText(
      clipboard({
        "text/plain": `See ${target.value}`,
        [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment(target.fragment!)!,
      }),
      importAll(imported),
    );
    expect(text).toBe(`See ${chip("Fix the login flow")}`);
    expect(imported.map((fragment) => fragment.records)).toEqual([target.fragment!.records]);
  });

  it("makes a chip of a v2 link pasted without T3's clipboard format", () => {
    const text = importPastedComposerText(
      clipboard({ "text/plain": "[Login](t3-thread://v2/env-1/thread-1)" }),
      importAll([]),
    );
    expect(text).toBe(chip("Login"));
    const withBrackets = clipboard({
      "text/plain": String.raw`[Fix \[login\]](https://app.t3.codes/threads/env-1/thread-1)`,
    });
    expect(importPastedComposerText(withBrackets, importAll([]))).toBe(chip("Fix login"));
  });

  it("keeps the link when the composer cannot take the thread", () => {
    const pasted = "https://app.t3.codes/threads/env-1/thread-1";
    expect(importPastedComposerText(clipboard({ "text/plain": pasted }), () => new Map())).toBe(
      pasted,
    );
  });

  it("drops a leading BOM so a fenced link example stays literal and the link after it a chip", () => {
    const fenced = "~~~\n<t3-thread://v2/env-1/thread-1>\n~~~";
    const text = importPastedComposerText(
      clipboard({ "text/plain": `\uFEFF${fenced}\n<t3-thread://v2/env-1/thread-1>` }),
      importAll([]),
    );
    expect(text).toBe(`${fenced}\n${chip("Thread")}`);
  });

  it("imports CRLF and CR clipboard text with LF line breaks", () => {
    expect(
      importPastedComposerText(clipboard({ "text/plain": "x\r\n\r\ny\rz" }), () => new Map()),
    ).toBe("x\n\ny\nz");
  });

  it("drops a copied terminal excerpt link while keeping the text around it", () => {
    const terminal: TerminalContextRecord = {
      version: 1,
      contextId: "terminal_terminal-1" as ComposerContextId,
      kind: "terminal",
      label: "Terminal 1 lines 1-2",
      terminalId: "terminal-1",
      terminalLabel: "Terminal 1",
      lineStart: 1,
      lineEnd: 2,
      text: "npm test",
    };
    const link = `[${terminal.label}](t3-context://v1/terminal/${terminal.contextId})`;
    const fragment: ComposerContextClipboardFragment = {
      version: 1,
      source: { environmentId: EnvironmentId.make("env-1") },
      records: [terminal],
    };
    const before = "Before ";
    const after = " after.";
    const text = importPastedComposerText(
      clipboard({
        "text/plain": `${before}${link}${after}`,
        [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment(fragment)!,
      }),
      () => new Map(),
    );
    expect(text).toBe(`${before}${after}`);
    expect(text).not.toContain("t3-context://v1/terminal");
  });

  it("drops a terminal excerpt link pasted without T3's clipboard format", () => {
    const terminal = "[Terminal 1](t3-context://v1/terminal/terminal_1)";
    const file = "[notes.txt](t3-context://v1/file/file_notes)";
    const text = importPastedComposerText(
      clipboard({ "text/plain": `Keep ${file} and drop ${terminal}` }),
      importAll([]),
    );
    expect(text).toBe(`Keep ${file} and drop `);
    expect(text).not.toContain("t3-context://v1/terminal");
  });
});
