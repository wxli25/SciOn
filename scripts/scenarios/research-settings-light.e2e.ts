/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

/** For each page: a setting that stays, then settings SciOn leaves out, by the id of their row. */
const PAGES = [
  [
    "general",
    "delete-confirmation",
    ["terminal-close-confirmation", "project-grouping", "time-format"],
  ],
  ["appearance", "interface-font", ["terminal-font", "code-font", "environment-identification"]],
  ["chat", "send-shortcut", ["composer-rich-text", "side-threads", "screen-reader"]],
  ["voice", "voice-microphone", ["speech-post-processing", "speech-silence-filtering"]],
  ["providers", "providers", ["usage-providers", "text-generators"]],
  ["threads", "default-model", ["new-threads", "auto-settle-merged-threads", "snooze"]],
  ["browser", "browser-search-engine", ["browser-default-viewport", "browser-recordings"]],
  ["maintenance", "storage-delete-now", ["background", "updates"]],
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
      // The sidebar offers no page of trial features, scheduled runs, keys, shortcuts or captures.
      const page = (english: string, translated: string) =>
        screen.getByRole("button", { name: chinese ? translated : english, exact: true });
      await expect(page("Browser", "浏览器")).toBeVisible();
      await expect(page("Labs", "实验功能")).toHaveCount(0);
      await expect(page("Scheduled tasks", "定时任务")).toHaveCount(0);
      await expect(page("Secrets", "凭据")).toHaveCount(0);
      await expect(page("Keybindings", "快捷键")).toHaveCount(0);
      await expect(page("SnapShots", "快照")).toHaveCount(0);
      // No page is left with a folded group that has nothing in it.
      await t3.open("/settings/appearance");
      await expect(browser.locator('[id="interface-font"]')).toBeVisible();
      await expect(
        screen.getByRole("button", { name: chinese ? "高级" : "Advanced", exact: true }),
      ).toHaveCount(0);
      // An agent's page shows its status and its models; its name, program and variables are folded.
      await t3.open("/settings/providers");
      const advanced = screen.getByRole("button", {
        name: chinese ? "高级" : "Advanced",
        exact: true,
      });
      await expect(advanced).toBeVisible({ timeout: 120_000 });
      const name = browser.locator('[id$="-display-name"]');
      await expect(name).toBeHidden();
      await app.screenshot(`research-settings-light-provider-folded-${language}`);
      await advanced.click();
      await expect(name).toBeVisible();
      await app.screenshot(`research-settings-light-provider-unfolded-${language}`);
      // The settings name the subject they apply to, and no machine.
      const scope = (english: string, translated: string) =>
        browser.locator(`[aria-label^="${chinese ? translated : english}"]`);
      await expect(scope("Subject scope", "课题范围")).toBeVisible();
      await expect(scope("Environment scope", "环境范围")).toHaveCount(0);
    },
  );
