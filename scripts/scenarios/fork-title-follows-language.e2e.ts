import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test("A response fork gets its title in the app's language", WEB, async ({ t3, app, screen }) => {
  const project = await t3.project("demo");
  const thread = await t3.thread({ project, title: "笔记", messages: ["first"] });
  await t3.open("/settings/general");
  await screen.getByLabel("Language", { exact: true }).tap({ timeout: 120_000 });
  await screen.getByText("中文（简体）", { exact: true }).tap();
  await screen.getByLabel("语言", { exact: true }).waitFor();

  await t3.open(thread);
  await expect(screen.getByText("first fixture turn complete", { exact: false })).toBeVisible();
  await screen.getByRole("button", "从这条回复分叉").first().tap();
  const forkActions = screen.getByRole("button", "笔记 的分叉 的会话操作");

  await app.screenshot("chinese-fork-title");
  await expect(forkActions).toBeVisible();
});
