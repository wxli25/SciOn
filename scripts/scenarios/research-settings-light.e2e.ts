/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

/** For each page: a setting that stays, then settings SciOn leaves out, by the id of their row. */
const PAGES = [
  ["general", "delete-confirmation", ["terminal-close-confirmation", "project-grouping"]],
  [
    "appearance",
    "interface-font",
    ["terminal-font", "environment-identification", "composer-context"],
  ],
  ["providers", "providers", ["usage-providers", "text-generators"]],
  ["threads", "default-model", ["new-threads", "auto-settle-merged-threads"]],
  [
    "browser",
    "browser-search-engine",
    ["browser-default-viewport", "browser-recordings", "browser-recording-frame-rate"],
  ],
] as const;

for (const language of ["en", "zh"] as const)
  test(
    `The settings leave out what a researcher has no use for (${language})`,
    WEB,
    async ({ t3, app, browser, screen }) => {
      const chinese = language === "zh";
      if (chinese)
        await browser.addInitScript(() =>
          localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" })),
        );
      await t3.project(chinese ? "文献综述" : "Literature review");
      for (const [path, kept, leftOut] of PAGES) {
        await t3.open(`/settings/${path}`);
        await expect(browser.locator(`[id="${kept}"]`)).toBeVisible({ timeout: 120_000 });
        for (const id of leftOut) await expect(browser.locator(`[id="${id}"]`)).toHaveCount(0);
        await app.screenshot(`research-settings-light-${path}-${language}`);
      }
      // The sidebar offers no page of trial features, scheduled runs or a vault of keys.
      const page = (english: string, translated: string) =>
        screen.getByRole("button", { name: chinese ? translated : english, exact: true });
      await expect(page("Browser", "浏览器")).toBeVisible();
      await expect(page("Labs", "实验功能")).toHaveCount(0);
      await expect(page("Scheduled tasks", "定时任务")).toHaveCount(0);
      await expect(page("Secrets", "凭据")).toHaveCount(0);
    },
  );
