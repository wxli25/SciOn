/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

const inChinese = () =>
  localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));

test(
  "The Research settings page shows where SciOn keeps material and the output language",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.addInitScript(inChinese);
    await t3.project("文献综述");
    await t3.open("/settings/research");
    await expect(browser.locator('[data-settings-section="/settings/research"]')).toHaveText(
      "科研",
      { timeout: 120_000 },
    );
    for (const row of ["新课题文件夹", "论文库", "对话与记忆", "科研输出语言"])
      await expect(screen.getByText(row, { exact: true })).toBeVisible();
    // The paper library sits in the app data folder, whose path the row beside it shows.
    const paths = await browser.evaluate(() =>
      [...document.querySelectorAll("[data-research-folder]")].map(
        (node) => node.textContent ?? "",
      ),
    );
    expect(paths.some((path) => /[\\/]papers$/.test(path))).toBe(true);
    expect(paths.length).toBe(3);
    await expect(screen.getByLabel("科研输出语言", { exact: true })).toHaveText("跟随界面语言");
    await app.screenshot("research-settings-zh");

    await t3.open("/settings/general");
    await screen.getByLabel("语言", { exact: true }).waitFor();
    await expect(screen.getByLabel("科研输出语言", { exact: true })).toHaveCount(0);
    await screen.getByLabel("语言", { exact: true }).click();
    await screen.getByRole("option").first().waitFor();
    const languages = await screen.getByRole("option").allTextContents();
    expect(languages.map((language) => language.trim()).toSorted()).toEqual(
      ["English", "中文（简体）", "系统默认"].toSorted(),
    );
  },
);

test(
  "A file SciOn cannot import says why in the window's language",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.addInitScript(inChinese);
    await t3.project("文献综述");
    await t3.open();
    await screen.getByRole("button", "切换右侧面板").click();
    await screen.getByRole("button", { name: "论文", exact: true }).click();
    await expect(screen.getByRole("button", "导入 PDF")).toBeVisible();
    const pick = (content: string) =>
      browser.evaluate((text) => {
        const input = document.querySelector<HTMLInputElement>(
          'input[type="file"][accept*="pdf"]',
        )!;
        const files = new DataTransfer();
        files.items.add(new File([text], "broken.pdf", { type: "application/pdf" }));
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return null;
      }, content);
    const alert = screen.getByRole("alert");

    await pick("not a PDF");
    await expect(alert).toHaveText("这个文件不是 PDF。", { timeout: 60_000 });
    // A PDF header over a body PDF.js cannot parse.
    await pick("%PDF-1.7\nbroken");
    await expect(alert).toHaveText("无法读取这份 PDF 或这一页。请检查文件是否损坏或设了密码。", {
      timeout: 60_000,
    });
    await app.screenshot("research-import-error-zh");
  },
);
