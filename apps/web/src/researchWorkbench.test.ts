import { describe, expect, it } from "vite-plus/test";

import { promptLinkFor } from "./components/promptLinks/copyPromptLink";
import { detectComposerTrigger } from "./composer-logic";
import { offeredEditors } from "./editorPreferences";

describe("what SciOn leaves out of the menus", () => {
  it("reads a number sign as plain text, with no pull request menu", () => {
    expect(detectComposerTrigger("see #12", 7)).toBeNull();
    expect(detectComposerTrigger("@notes", 6)?.kind).toBe("path");
  });

  it("offers no link to T3's hosted app for a prompt", () => {
    expect(promptLinkFor("Summarise this paper")).toBeNull();
  });

  it("opens files with the system's file manager only, not a code editor", () => {
    expect(offeredEditors(["vscode", "cursor", "file-manager"])).toEqual(["file-manager"]);
    expect(offeredEditors(["vscode"])).toEqual([]);
  });
});
