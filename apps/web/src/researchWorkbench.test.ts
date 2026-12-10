import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { promptLinkFor } from "./components/promptLinks/copyPromptLink";
import { getProviderSummary } from "./components/settings/providerStatus";
import {
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./components/threadActionMenu.logic";
import { detectComposerTrigger } from "./composer-logic";
import { offeredEditors } from "./editorPreferences";
import { OFFERED_BUILT_IN_THEMES } from "./themePalette";

const thread: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

const unchecked: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: false,
  version: null,
  status: "warning",
  auth: { status: "unknown" },
  checkedAt: "2026-08-23T00:00:00.000Z",
  message: "Codex provider status has not been checked in this session yet.",
  models: [],
  slashCommands: [],
  skills: [],
};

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

  it("offers no way to put a thread aside or copy its id, yet still wakes one put aside", () => {
    const ids = (state: ThreadActionMenuState) =>
      buildThreadActionMenuItems(state).flatMap((item) => [
        item.id,
        ...(item.children ?? []).map((child) => child.id),
      ]);
    expect(ids(thread)).not.toContain("snooze");
    expect(ids(thread)).not.toContain("copy-thread-id");
    expect(ids(thread)).toContain("copy-thread");
    expect(ids({ ...thread, isSnoozed: true })).toContain("unsnooze");
  });

  it("says an agent is being checked, not that it is missing, before its first check", () => {
    expect(getProviderSummary(unchecked)).toEqual({
      headline: "Checking provider status",
      detail: null,
    });
    expect(getProviderSummary({ ...unchecked, message: "codex is not on PATH." }).headline).toBe(
      "Not found",
    );
  });

  it("offers the built-in themes without the one named after T3 Chat", () => {
    expect(OFFERED_BUILT_IN_THEMES.map((theme) => theme.id)).toEqual([
      "grove",
      "ocean",
      "ember",
      "iris",
    ]);
  });
});
