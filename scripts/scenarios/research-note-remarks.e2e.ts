// @effect-diagnostics nodeBuiltinImport:off - The scenario reads the notes file a researcher can also open.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { callTool, replayModelListed, TOOL_CALL } from "./research-papers.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

for (const language of ["en", "zh"] as const)
  test(
    `Change what was written on a note, be told when it changed elsewhere, and delete it (${language})`,
    WEB,
    async ({ t3, app, screen, browser }) => {
      const chinese = language === "zh";
      const label = (english: string, translated: string) => (chinese ? translated : english);
      if (chinese)
        await browser.addInitScript(() => {
          try {
            localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
          } catch {
            // A sandboxed frame runs this too and has no storage.
          }
        });
      const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
        runPromise(rpcClient(T3_HOME, app.baseUrl!).pipe(Effect.flatMap(use), Effect.scoped));
      await call((client) => replayModelListed(client, TOOL_CALL.model));
      const { projectId } = await call((client) =>
        client["projects.createNew"]({ name: "Note remarks " + language, plainFolder: true }),
      );
      t3.trackProject(projectId);
      const thread = await call((client) =>
        client["projects.openSubject"]({
          projectId,
          preferredModel: TOOL_CALL,
        }),
      );
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
        "base64",
      );
      const paper = await call((client) =>
        client["research.import"]({ projectId, title: "Observations.pdf", data }),
      );
      const saved = await call((client) =>
        client["research.saveNote"]({
          projectId,
          passage: { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." },
          comment: "First thought.",
        }),
      );
      const stored = () =>
        call((client) => client["research.list"]({ projectId })).then((list) => list.notes);

      const openNotes = async () => {
        await t3.open(thread);
        // The panel stays open across a reload.
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        await screen.getByRole("button", { name: label("Notes", "摘记"), exact: true }).click();
      };
      await openNotes();
      const note = screen.getByRole("article");
      const edit = note.getByRole("button", { name: label("Edit", "编辑"), exact: true });
      const save = note.getByRole("button", { name: label("Save", "保存"), exact: true });
      const remark = note.getByRole("textbox", { name: label("My remark", "我的备注") });
      const conditions = note.getByRole("textbox", { name: label("Conditions", "成立条件") });
      await expect(note.getByText("First thought.", { exact: true })).toBeVisible();

      // The remark, the conditions and both marks are saved together and shown under the excerpt.
      await edit.click();
      await expect(remark).toHaveValue("First thought.");
      await remark.fill("Holds on bench A only.");
      await conditions.fill("Bench A, three runs");
      await note.getByRole("checkbox").first().click();
      await note.getByRole("checkbox").nth(1).click();
      await save.click();
      await expect(note.getByText("Holds on bench A only.", { exact: true })).toBeVisible();
      await expect(
        note.getByText(label("Conditions: Bench A, three runs", "成立条件：Bench A, three runs"), {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        note.getByText(
          label("Supposed by the authors · Checked against the paper", "作者推测 · 已核对"),
          { exact: true },
        ),
      ).toBeVisible();
      const [changed] = await stored();
      expect(changed).toMatchObject({
        id: saved.id,
        comment: "Holds on bench A only.",
        conditions: "Bench A, three runs",
        standing: "speculated",
        checked: true,
      });
      await app.screenshot(`research-note-remarks-${language}`);

      // A change made elsewhere while the form is open is not written over without a look.
      await edit.click();
      await call((client) =>
        client["research.updateNote"]({
          projectId,
          noteId: saved.id,
          revision: changed!.revision,
          comment: "Changed by a task.",
        }),
      );
      await remark.fill("Mine again.");
      await save.click();
      await expect(
        note
          .getByRole("alert")
          .getByText(
            label(
              "This note has changed since it was opened here. Review it, then save again.",
              "这条摘记在打开后有改动。请核对后再保存。",
            ),
          ),
      ).toBeVisible();
      await expect(remark).toHaveValue("Mine again.");
      expect((await stored())[0]).toMatchObject({ comment: "Changed by a task." });
      await save.click();
      await expect(note.getByText("Mine again.", { exact: true })).toBeVisible();

      // The file a researcher can open says the same, and a reload shows it again.
      const { root } = await call((client) => client["research.background"]({ projectId }));
      const file = await NodeFSP.readFile(NodePath.join(root, "notes.md"), "utf8");
      expect(file).toContain("> Signal drift decreased.\n\nMine again.\n");
      expect(file).toContain("Conditions: Bench A, three runs");
      await browser.reload();
      await openNotes();
      await expect(note.getByText("Mine again.", { exact: true })).toBeVisible();

      // Conditions an agent adds stay apart from the researcher's and name the agent. The form is
      // open meanwhile: its save is refused once, because the note changed under it.
      await edit.click();
      await call((client) =>
        callTool(client, thread.threadId, "research_note_conditions", {
          noteId: saved.id,
          conditions: "Recalibrated sensor, page 2",
        }),
      );
      const added = label(
        "Conditions (added by devReplay): Recalibrated sensor, page 2",
        "成立条件（devReplay 补充）：Recalibrated sensor, page 2",
      );
      await expect
        .poll(async () => (await stored())[0])
        .toMatchObject({
          conditions: "Bench A, three runs",
          agentConditions: { text: "Recalibrated sensor, page 2", agent: "devReplay" },
        });
      // The open panel shows it when the turn ends, without being reopened.
      await expect(note.getByText(added, { exact: true })).toBeVisible();
      await remark.fill("Mine, after the agent.");
      await save.click();
      await expect(note.getByRole("alert")).toBeVisible();
      await expect(remark).toHaveValue("Mine, after the agent.");
      await save.click();
      await expect(note.getByText("Mine, after the agent.", { exact: true })).toBeVisible();
      await expect(note.getByText(added, { exact: true })).toBeVisible();
      await expect(
        note.getByText(label("Conditions: Bench A, three runs", "成立条件：Bench A, three runs"), {
          exact: true,
        }),
      ).toBeVisible();
      await app.screenshot(`research-note-agent-conditions-${language}`);
      // The researcher can take them off again; their own conditions stay.
      await edit.click();
      await note.getByRole("button", { name: label("Remove", "移除"), exact: true }).click();
      await save.click();
      await expect(note.getByText(added, { exact: true })).toHaveCount(0);
      expect((await stored())[0]).not.toHaveProperty("agentConditions");
      expect((await stored())[0]).toMatchObject({ conditions: "Bench A, three runs" });

      // Deleting asks once more on the same button.
      await edit.click();
      await note.getByRole("button", { name: label("Delete", "删除"), exact: true }).click();
      expect(await stored()).toHaveLength(1);
      await note
        .getByRole("button", { name: label("Delete this note", "删除这条摘记"), exact: true })
        .click();
      await expect(
        screen.getByText(label("No notes in this subject yet.", "这个课题还没有摘记。")),
      ).toBeVisible();
      expect(await stored()).toHaveLength(0);
    },
  );
