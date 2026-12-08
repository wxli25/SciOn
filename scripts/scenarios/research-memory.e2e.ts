// @effect-diagnostics nodeBuiltinImport:off - The scenario checks the subject file a researcher can also open.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { ProviderInstanceId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

for (const language of ["en", "zh"] as const)
  test(
    `Keep a subject's description and long-term memory in the Memory panel (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      const label = (english: string, translated: string) => (chinese ? translated : english);
      if (chinese)
        await browser.addInitScript(() => {
          localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
        });
      const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
        runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Grounding study " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      const thread = await call((client) =>
        client["projects.openSubject"]({
          projectId,
          preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
        }),
      );
      const background = () => call((client) => client["research.background"]({ projectId }));

      const openMemory = async () => {
        await t3.open(thread);
        // The panel stays open across a reload.
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        await screen.getByRole("button", { name: label("Memory", "记忆"), exact: true }).click();
      };
      await openMemory();
      const panel = screen.getByRole("region", { name: label("Memory", "记忆"), exact: true });
      const description = panel.getByRole("textbox", {
        name: label("Subject description", "课题说明"),
      });
      const save = panel.getByRole("button", { name: label("Save", "保存"), exact: true });
      const { root } = await background();
      await expect(description).toHaveValue("# Grounding study " + language);
      await expect(panel.getByText(root, { exact: true })).toBeVisible();
      await expect(panel.getByText(label("No memory yet.", "还没有记忆。"))).toBeVisible();
      // Nothing to save until the text differs from the file.
      await expect(save).toHaveCount(0);

      const written = "# Grounding study\n\nCompare referring-expression baselines on RefCOCO.";
      await description.fill(written);
      await save.click();
      await expect(save).toHaveCount(0);
      expect(await NodeFSP.readFile(NodePath.join(root, "subject.md"), "utf8")).toBe(
        written + "\n",
      );

      // The file changed outside the panel: the first save is refused and keeps both texts,
      // the second one replaces the file on purpose.
      await NodeFSP.writeFile(NodePath.join(root, "subject.md"), "# Edited elsewhere\n");
      await description.fill("# Mine");
      await save.click();
      await expect(
        screen.getByText(chinese ? /在你打开后被改动过/ : /has changed since it was opened here/),
      ).toBeVisible();
      await expect(description).toHaveValue("# Mine");
      expect((await background()).description).toBe("# Edited elsewhere");
      await save.click();
      await expect(save).toHaveCount(0);
      expect((await background()).description).toBe("# Mine");

      const entry = panel.getByRole("textbox", { name: label("Memory entry", "记忆条目") });
      await panel.getByRole("button", { name: label("Add", "添加"), exact: true }).click();
      await entry.fill("grounding 译作“指代定位”");
      await save.click();
      const saved = panel.getByRole("article");
      await expect(saved).toHaveText(/grounding 译作“指代定位”/);
      await expect(panel.getByText(label("No memory yet.", "还没有记忆。"))).toHaveCount(0);

      await saved.getByRole("button", { name: label("Edit", "编辑"), exact: true }).click();
      await expect(entry).toHaveValue("grounding 译作“指代定位”");
      await entry.fill("grounding 译作“定位”，不译作“接地”");
      await save.click();
      await expect(saved).toHaveText(/grounding 译作“定位”，不译作“接地”/);
      await app.screenshot("research-memory-" + language);

      // An entry the agent saves during a turn appears once the turn ends.
      await call((client) =>
        client["research.saveMemory"]({ projectId, text: "Prefers tables over prose." }),
      );
      await expect(saved).toHaveCount(1);
      const composer = screen.getByRole("textbox").first();
      await composer.fill("Continue.");
      await composer.press("Enter");
      await expect(saved).toHaveCount(2);

      // Reopening the app shows what was saved.
      await browser.reload();
      await openMemory();
      await expect(description).toHaveValue("# Mine");
      await expect(saved).toHaveText([
        /grounding 译作“定位”，不译作“接地”/,
        /Prefers tables over prose\./,
      ]);

      await saved
        .first()
        .getByRole("button", { name: label("Edit", "编辑"), exact: true })
        .click();
      await panel.getByRole("button", { name: label("Delete", "删除"), exact: true }).click();
      await expect(saved).toHaveText([/Prefers tables over prose\./]);
      expect((await background()).memory.map((item) => item.text)).toEqual([
        "Prefers tables over prose.",
      ]);
    },
  );
