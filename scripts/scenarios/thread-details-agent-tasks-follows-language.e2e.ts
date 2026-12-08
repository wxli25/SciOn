import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test("Agent tasks follows the Chinese language setting", WEB, async ({ t3, app, screen }) => {
  await t3.project("demo");
  await t3.open("/settings/general");
  await screen.getByLabel("Language", { exact: true }).tap({ timeout: 120_000 });
  await screen.getByText("中文（简体）", { exact: true }).tap();
  await screen.getByLabel("语言", { exact: true }).waitFor();

  await t3.open("/settings/appearance");
  await screen.getByRole("button", /^会话详情：已启用 \d+\/\d+ 项$/).tap({ timeout: 120_000 });
  await screen.getByText("在会话详情中显示", { exact: true }).waitFor();

  await app.screenshot("chinese-thread-details-options");
  await expect(screen.getByRole("menuitemcheckbox", "Agent tasks", { exact: true })).toHaveCount(0);
  await expect(screen.getByRole("menuitemcheckbox", "智能体任务", { exact: true })).toHaveCount(1);
});
