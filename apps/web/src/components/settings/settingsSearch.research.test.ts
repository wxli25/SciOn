import { expect, it } from "vite-plus/test";

import {
  isSettingsPageListed,
  searchSettings,
  settingsNavGroups,
  SETTINGS_SEARCH_ITEMS,
} from "./settingsSearch";

it("lists no page for writing code or for reaching this computer from another", () => {
  expect(settingsNavGroups(true).map((group) => group.paths)).toEqual([
    [
      "/settings/general",
      "/settings/appearance",
      "/settings/chat",
      "/settings/keybindings",
      "/settings/voice",
      "/settings/snap-shot",
    ],
    ["/settings/providers", "/settings/threads", "/settings/browser", "/settings/scheduled-tasks"],
    ["/settings/secrets"],
    ["/settings/maintenance", "/settings/labs", "/settings/about", "/settings/archived"],
  ]);
  expect(settingsNavGroups(false).flatMap((group) => group.paths)).not.toContain(
    "/settings/secrets",
  );
});

it("finds no row on a page it leaves out", () => {
  const unlisted = SETTINGS_SEARCH_ITEMS.filter((item) => !isSettingsPageListed(item.to));
  expect(new Set(unlisted.map((item) => item.to))).toEqual(
    new Set([
      "/settings/diffs",
      "/settings/projects",
      "/settings/source-control",
      "/settings/worktrees",
      "/settings/devices",
      "/settings/connections",
      "/settings/access",
    ]),
  );
  for (const item of unlisted) {
    expect(
      searchSettings(item.title).map((result) => result.id),
      item.title,
    ).not.toContain(item.id);
  }
  expect(searchSettings("theme").length).toBeGreaterThan(0);
});
