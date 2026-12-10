// @effect-diagnostics nodeBuiltinImport:off - The scenario reads the fixture PDF a researcher would import.
import * as NodeFSP from "node:fs/promises";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { ProviderInstanceId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { highlightedPassage } from "./research-papers.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

type Client = Effect.Success<ReturnType<typeof rpcClient>>;

for (const language of ["en", "zh"] as const)
  test(
    `Put a note into a second subject, where it has its own remark and still opens its source (${language})`,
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
      const subject = async (name: string) => {
        const { projectId } = await call((client) =>
          client["projects.createNew"]({ name, plainFolder: true }),
        );
        t3.trackProject(projectId);
        const thread = await call((client) =>
          client["projects.openSubject"]({
            projectId,
            preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
          }),
        );
        return { projectId, thread, name };
      };
      const first = await subject("Drift study " + language);
      const second = await subject("Sensor survey " + language);
      const data = await NodeFSP.readFile(
        new URL("../../apps/server/test/fixtures/research/observations.pdf", import.meta.url),
        "base64",
      );
      const paper = await call((client) =>
        client["research.import"]({
          projectId: first.projectId,
          title: "Observations.pdf",
          data,
        }),
      );
      const saved = await call((client) =>
        client["research.saveNote"]({
          projectId: first.projectId,
          passage: { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." },
          comment: "Why the drift study keeps it.",
        }),
      );
      const notesOf = (projectId: typeof first.projectId) =>
        call((client) => client["research.list"]({ projectId })).then((list) => list.notes);

      const openNotes = async (of: typeof first) => {
        await t3.open(of.thread);
        // The panel stays open from one subject to the next.
        const toggle = screen.getByRole("button", {
          name: chinese ? /^切换右侧面板/ : /^Toggle right panel/,
        });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        await screen.getByRole("button", { name: label("Notes", "摘记"), exact: true }).click();
      };
      await openNotes(first);
      const note = screen.getByRole("article");
      const linkTo = note.getByRole("button", {
        name: label("Link to another subject", "关联到其他课题"),
      });
      await expect(note.getByText("Why the drift study keeps it.", { exact: true })).toBeVisible();

      // Linking names the subject, and the note then says where else it is.
      await linkTo.click();
      await screen.getByRole("menuitem", { name: second.name, exact: true }).click();
      await expect(
        screen.getByText(label(`Linked to ${second.name}`, `已关联到 ${second.name}`), {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        note.getByText(label(`Also in: ${second.name}`, `也在：${second.name}`), { exact: true }),
      ).toBeVisible();
      await app.screenshot(`research-note-subjects-first-${language}`);
      // A subject that already holds the note is no longer offered.
      if ((await linkTo.count()) > 0) {
        await linkTo.click();
        await expect(screen.getByRole("menuitem", { name: second.name, exact: true })).toHaveCount(
          0,
        );
        await browser.keyboard.press("Escape");
      }

      // The second subject has the same note, its paper, and a remark of its own to write.
      const [copy] = await notesOf(second.projectId);
      expect(copy).toMatchObject({ id: saved.id, comment: "", origin: { subject: first.name } });
      await openNotes(second);
      await expect(
        note.getByText(label(`Also in: ${first.name}`, `也在：${first.name}`), { exact: true }),
      ).toBeVisible();
      const linkedFrom = note.getByText(
        label(`Linked from ${first.name}`, `关联自 ${first.name}`),
        { exact: true },
      );
      await expect(linkedFrom).toHaveCount(0);
      await expect(note.getByText("Why the drift study keeps it.")).toHaveCount(0);
      await note.getByRole("button", { name: label("Edit", "编辑"), exact: true }).click();
      await note
        .getByRole("textbox", { name: label("My remark", "我的备注") })
        .fill("Why the survey keeps it.");
      await note.getByRole("button", { name: label("Save", "保存"), exact: true }).click();
      await expect(note.getByText("Why the survey keeps it.", { exact: true })).toBeVisible();
      await app.screenshot(`research-note-subjects-second-${language}`);
      // Its source opens in this subject: the paper came along with the note.
      await note.getByRole("button", { name: /Observations\.pdf/ }).click();
      await expect
        .poll(() => highlightedPassage(browser))
        .toEqual(["2", 46, "Signal drift decreased."]);

      // The first subject's remark is still its own.
      expect((await notesOf(first.projectId))[0]).toMatchObject({
        id: saved.id,
        comment: "Why the drift study keeps it.",
      });
      expect((await notesOf(second.projectId))[0]).toMatchObject({
        id: saved.id,
        comment: "Why the survey keeps it.",
      });

      // Deleted in the first subject, the note stays here and says where it came from.
      await call((client) =>
        client["research.deleteNote"]({
          projectId: first.projectId,
          noteId: saved.id,
          revision: saved.revision,
        }),
      );
      await browser.reload();
      await openNotes(second);
      await expect(note.getByText("Why the survey keeps it.", { exact: true })).toBeVisible();
      await expect(linkedFrom).toBeVisible();
    },
  );
