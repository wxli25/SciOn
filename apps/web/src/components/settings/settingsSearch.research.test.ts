import { expect, it } from "vite-plus/test";

import { isSettingLeftOut, LIGHT_SETTINGS_LEFT_OUT } from "./lightSettings";
import {
  isSettingsPageListed,
  isSettingsPageOpen,
  searchSettings,
  settingsForThisPlatform,
  settingsNavGroups,
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "./settingsSearch";

it("lists no page for writing code or for reaching this computer from another", () => {
  expect(settingsNavGroups(true).map((group) => group.paths)).toEqual([
    [
      "/settings/general",
      "/settings/research",
      "/settings/appearance",
      "/settings/chat",
      "/settings/voice",
    ],
    ["/settings/providers", "/settings/threads", "/settings/browser"],
    ["/settings/maintenance", "/settings/about", "/settings/archived"],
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
      "/settings/labs",
      "/settings/scheduled-tasks",
      "/settings/secrets",
      "/settings/keybindings",
      "/settings/snap-shot",
    ]),
  );
  for (const item of unlisted) {
    expect(
      searchSettings(item.title).map((result) => result.id),
      item.title,
    ).not.toContain(item.id);
  }
  expect(searchSettings("theme").length).toBeGreaterThan(0);
  expect(searchSettings("Clone into host folders").map((item) => item.id)).not.toContain(
    "ghq-clone-layout",
  );
});

it("finds the research folders and output language on the Research page", () => {
  for (const [query, id] of [
    ["paper library", "research-paper-library"],
    ["new subjects folder", "research-new-subjects-folder"],
    ["conversations and memory", "research-app-data"],
    ["research output language", "research-output-language"],
  ] as const) {
    const [first] = searchSettings(query);
    expect(first?.id, query).toBe(id);
    expect(first?.to, query).toBe("/settings/research");
  }
});

it("opens no page the sidebar leaves out, except a subject's settings", () => {
  for (const path of Object.keys(SETTINGS_SECTION_LABELS)) {
    expect(isSettingsPageOpen(path), path).toBe(
      path === "/settings/projects" || isSettingsPageListed(path as SettingsPath),
    );
  }
  for (const path of [
    "/settings/source-control",
    "/settings/worktrees",
    "/settings/connections",
    "/settings/access",
    "/settings/labs",
    "/settings/scheduled-tasks",
    "/settings/keybindings",
    "/settings/snap-shot",
  ])
    expect(isSettingsPageOpen(path), path).toBe(false);
  // Pages reached from a link on another page.
  for (const path of ["/settings/diagnostics", "/settings/open-source-licenses"])
    expect(isSettingsPageOpen(path), path).toBe(true);
});

it("leaves out the settings a researcher has no use for, and only settings that exist", () => {
  const known = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id as string, item]));
  for (const id of LIGHT_SETTINGS_LEFT_OUT.rows) {
    const item = known.get(id);
    expect(item, id).toBeDefined();
    expect(isSettingLeftOut(id), id).toBe(true);
    expect(
      settingsForThisPlatform([item!]).map((result) => result.id),
      id,
    ).toEqual([]);
  }
  for (const path of LIGHT_SETTINGS_LEFT_OUT.pages) expect(isSettingsPageListed(path)).toBe(false);
  // Rows next to them stay.
  for (const id of ["delete-confirmation", "interface-font", "browser-search-engine"])
    expect(settingsForThisPlatform([known.get(id)!]).map((result) => result.id)).toEqual([id]);
});
