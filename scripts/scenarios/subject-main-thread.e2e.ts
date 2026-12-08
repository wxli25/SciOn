/// <reference lib="dom" />
import { CommandId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { T3_HOME } from "../e2e.config.ts";
import { expect } from "e2e";
import { rpcClient, runPromise, test, uuid, WEB } from "./t3.ts";

test(
  "Each subject opens its own persistent main conversation",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const original = await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaceRoot = yield* fs.makeTempDirectory({
          directory: T3_HOME,
          prefix: "subject-",
        });
        const material = path.join(workspaceRoot, "observations.txt");
        yield* fs.writeFileString(material, "Existing material");
        const projectId = ProjectId.make(yield* uuid);
        const client = yield* rpcClient(T3_HOME, app.baseUrl!);
        yield* client["projects.mutate"]({
          type: "project.create",
          commandId: CommandId.make(yield* uuid),
          projectId,
          title: "Subject Alpha",
          workspaceRoot,
        });
        t3.trackProject(projectId);
        const beta = yield* client["projects.createNew"]({
          name: "Subject Beta",
          plainFolder: true,
        });
        t3.trackProject(beta.projectId);
        expect(yield* fs.readDirectory(beta.workspaceRoot)).toEqual(["subject.md"]);
        expect(yield* fs.readFileString(material)).toBe("Existing material");
        const start = (title: string, command: string) =>
          client["orchestration.launchThread"]({
            commandId: CommandId.make(command),
            projectId,
            title,
            modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
          });
        const first = yield* start("Original discussion", yield* uuid);
        yield* start("Another discussion", yield* uuid);
        return { threadId: first.threadId };
      }).pipe(Effect.scoped),
    );
    await t3.open(original);
    const alpha = screen
      .getByTestId("sidebar-project-folder")
      .getByRole("button", { name: /^Subject Alpha/ });
    const beta = screen
      .getByTestId("sidebar-project-folder")
      .getByRole("button", { name: /^Subject Beta/ });

    const composer = screen.getByRole("textbox");
    await composer.fill("Alpha observation");
    await composer.press("Enter");
    await expect(screen.getByText("Alpha observation", { exact: true }).first()).toBeVisible();
    await beta.click();
    await expect(screen.getByText("Alpha observation", { exact: true })).toBeHidden();
    await composer.fill("Beta observation");
    await composer.press("Enter");
    await expect(screen.getByText("Beta observation", { exact: true }).first()).toBeVisible();
    const betaPath = await browser.evaluate(() => location.pathname);
    await alpha.click();
    await expect(screen.getByText("Alpha observation", { exact: true }).first()).toBeVisible();
    const alphaPath = await browser.evaluate(() => location.pathname);
    expect(decodeURIComponent(alphaPath.split("/").at(-1) ?? "")).toBe(original.threadId);
    expect(alphaPath === betaPath).toBe(false);

    const arrow = screen.getByRole("button", { name: /^(Expand|Collapse) Subject Beta$/ });
    const expanded = await arrow.getAttribute("aria-expanded");
    await arrow.click();
    expect(await arrow.getAttribute("aria-expanded")).toBe(expanded === "true" ? "false" : "true");
    expect(await browser.evaluate(() => location.pathname)).toBe(alphaPath);
    await beta.click();
    await beta.click();
    await expect(screen.getByText("Beta observation", { exact: true }).first()).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toBe(betaPath);

    await t3.open();
    await alpha.click();
    await expect(screen.getByText("Alpha observation", { exact: true }).first()).toBeVisible();
    await beta.click();
    await expect(screen.getByText("Beta observation", { exact: true }).first()).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toBe(betaPath);
  },
);

test(
  "New subject and local folder actions open their main conversations",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const folder = await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = path.join(T3_HOME, "Imported subject");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "material.txt"), "Keep this material");
        return folder;
      }),
    );
    // The test runner reuses its server between files. Exercise the workspace entrance
    // both when previous scenarios left projects behind and when the library is empty.
    await browser.addInitScript(() => {
      localStorage.setItem(
        "t3code:client-settings:v1",
        JSON.stringify({ onboardingCompletedAt: "2026-01-01T00:00:00.000Z" }),
      );
    });
    await t3.open();
    await screen.getByRole("navigation", { name: "Threads" }).waitFor();
    const palette = screen.getByRole("dialog", "Command palette");
    const search = palette.getByRole("combobox");
    const action = async (label: string) => {
      await browser.keyboard.press("Control+k");
      await search.fill(`> ${label}`);
      await palette.getByText(label, { exact: true }).click();
    };
    const threadPath = () => browser.evaluate(() => location.pathname);
    const register = async () => {
      await palette.waitFor({ state: "hidden" });
      await expect.poll(threadPath).toMatch(/^\/(?!draft\/)[^/]+\/[^/]+$/);
      const id = decodeURIComponent((await threadPath()).split("/").at(-1)!);
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const { thread } = yield* client["orchestration.getThreadProjection"]({
            threadId: ThreadId.make(id),
          });
          t3.trackProject(thread.projectId);
        }).pipe(Effect.scoped),
      );
      return id;
    };
    await browser.keyboard.press("Control+k");
    for (const term of [
      "Open pull requests",
      "Open issues",
      "Share with guest",
      "Link pull request to thread",
    ]) {
      await search.fill(`> ${term}`);
      await expect(palette.getByText(term, { exact: true })).toHaveCount(0);
    }
    await browser.keyboard.press("Escape");
    // With no subject yet the empty home offers the same button; the sidebar's comes first.
    await screen.getByRole("button", { name: "Add subject", exact: true }).first().click();
    await expect(palette.getByText("Open local folder", { exact: true })).toBeVisible();
    await expect(palette.getByText("Git URL", { exact: true })).toHaveCount(0);
    await palette.getByText("New subject", { exact: true }).click();
    await search.fill("Created subject");
    await palette.getByRole("button", /^Create \(/).click();
    const created = await register();
    await action("Open local folder");
    await search.fill(folder);
    await browser.keyboard.press("Enter");
    await expect.poll(threadPath).not.toContain(created);
    const imported = await register();
    await expect(screen.getByRole("button", "Toggle terminal drawer")).toHaveCount(0);
    await screen.getByRole("button", { name: /^Toggle right panel/ }).click();
    await screen.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(screen.getByText("No notes in this subject yet.")).toBeVisible();
    await screen.getByRole("button", { name: /^Toggle right panel/ }).click();
    const rows = screen.getByTestId("sidebar-project-folder");
    await rows.getByRole("button", /^Created subject/).click();
    await expect.poll(threadPath).toContain(created);
    await rows.getByRole("button", /^Imported subject/).click();
    await expect.poll(threadPath).toContain(imported);
    await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        expect(yield* fs.readFileString(path.join(folder, "material.txt"))).toBe(
          "Keep this material",
        );
        expect(yield* fs.exists(path.join(folder, ".git"))).toBe(false);
      }),
    );
  },
);
