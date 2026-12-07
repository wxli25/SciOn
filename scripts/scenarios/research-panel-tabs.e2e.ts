import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Research panels use the Chinese subject vocabulary",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.addInitScript(() => {
      localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
    });
    await t3.project("文献综述");
    await t3.open();
    await screen.getByRole("button", "切换右侧面板").click();
    await screen.getByRole("button", { name: "论文", exact: true }).click();
    await expect(screen.getByText("这个课题还没有论文。")).toBeVisible();
    const add = screen.getByRole("button", "添加面板");
    await add.click();
    await screen.getByRole("menuitem", { name: "记忆", exact: true }).click();
    await expect(screen.getByText("还没有记忆。")).toBeVisible();
    await add.click();
    await screen.getByRole("menuitem", { name: "摘记", exact: true }).click();
    await expect(screen.getByText("这个课题还没有摘记。")).toBeVisible();
    await app.screenshot("research-panels-zh");
  },
);

test(
  "A subject's research panels open, switch and close beside the conversation",
  WEB,
  async ({ t3, app, screen }) => {
    const project = await t3.project("research-demo");
    const thread = await t3.thread({
      project,
      title: "Research session",
      messages: ["Study design question"],
    });
    await t3.open(thread);
    await expect(screen.getByRole("button", "Toggle terminal drawer")).toHaveCount(0);
    await expect(screen.getByRole("button", { name: "Pull requests", exact: true })).toHaveCount(0);
    await expect(screen.getByRole("button", { name: /^Attach files/ })).toBeVisible();
    const composer = screen.getByRole("textbox");
    await composer.fill("Study design");
    const toggle = screen.getByRole("button", { name: /^Toggle right panel/ });
    await toggle.click();
    for (const name of ["Terminal", "Diff", "Pull request", "Linked items", "Device"]) {
      await expect(screen.getByRole("button", { name: new RegExp(`^${name}`) })).toHaveCount(0);
    }
    await screen.getByRole("button", { name: "Papers", exact: true }).click();
    await expect(screen.getByText("No papers in this subject yet.")).toBeVisible();

    const add = screen.getByRole("button", "Add panel surface");
    await add.click();
    for (const name of ["Terminal", "Diff", "Pull request", "Linked items", "Device"]) {
      await expect(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })).toHaveCount(0);
    }
    for (const name of ["Files", "Browser"]) {
      await expect(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await screen.getByRole("menuitem", { name: "Papers", exact: true }).click();
    for (const [label, empty] of [
      ["Notes", "No notes in this subject yet."],
      ["Memory", "No memory yet."],
      ["Papers", "No papers in this subject yet."],
    ] as const) {
      await add.click();
      await screen.getByRole("menuitem", { name: label, exact: true }).click();
      await expect(screen.getByText(empty)).toBeVisible();
    }
    await expect(screen.getByRole("button", { name: "Close Papers", exact: true })).toHaveCount(1);
    await screen.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(screen.getByText("No notes in this subject yet.")).toBeVisible();
    await app.screenshot("research-tabs");
    await screen.getByRole("button", { name: "Close Notes", exact: true }).click();
    await expect(screen.getByText("No notes in this subject yet.")).toBeHidden();
    await toggle.click();
    await expect(add).toBeHidden();
    await expect(composer).toHaveText("Study design");
    await toggle.click();
    await expect(add).toBeVisible();
    await expect(screen.getByRole("button", { name: "Close Notes", exact: true })).toHaveCount(0);
  },
);
