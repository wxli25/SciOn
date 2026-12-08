/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Reads the fixture PDFs a researcher would drop or attach.
import * as NodeFSP from "node:fs/promises";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { ProviderInstanceId } from "@t3tools/contracts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const fixture = (name: string) =>
  NodeFSP.readFile(
    new URL(`../../apps/server/test/fixtures/research/${name}`, import.meta.url),
    "base64",
  );

for (const language of ["en", "zh"] as const)
  test(
    `Drop or attach a PDF to add it to the subject's papers, and reopen it where it was left (${language})`,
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
      const thread = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl!);
          const project = yield* client["projects.createNew"]({
            name: "Paper import " + language,
            plainFolder: true,
          });
          t3.trackProject(project.projectId);
          return yield* client["projects.openSubject"]({
            projectId: project.projectId,
            preferredModel: { instanceId: ProviderInstanceId.make("devReplay"), model: "default" },
          });
        }).pipe(Effect.scoped),
      );
      await t3.open(thread);
      await expect(screen.getByRole("textbox").first()).toBeVisible();
      const back = screen.getByRole("button", label("Back to papers", "返回论文列表"));
      const pageText = (page: number) =>
        browser.evaluate(
          (number: number) =>
            document.querySelector(`[data-pdf-page="${number}"]`)?.textContent ?? "",
          page,
        );
      /** The page that fills most of the reader. */
      const shownPage = () =>
        browser.evaluate(() => {
          const layers = [...document.querySelectorAll<HTMLElement>("[data-pdf-text-layer]")];
          const pane = layers[0]?.closest("section")?.getBoundingClientRect();
          if (!pane) return 0;
          let best = 0;
          let area = 0;
          for (const layer of layers) {
            const box = layer.getBoundingClientRect();
            const seen = Math.max(
              0,
              Math.min(box.bottom, pane.bottom) - Math.max(box.top, pane.top),
            );
            if (seen > area) [best, area] = [Number(layer.dataset.pdfPage), seen];
          }
          return best;
        });

      // A PDF dropped on the conversation goes to the subject's papers and opens there.
      await browser.evaluate(
        (encoded: string) => {
          const target = document.querySelector('[data-chat-workspace-drop-target="true"]')!;
          const transfer = new DataTransfer();
          transfer.items.add(
            new File([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], "Observations.pdf", {
              type: "application/pdf",
            }),
          );
          for (const type of ["dragenter", "dragover", "drop"])
            target.dispatchEvent(
              new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
            );
          return null;
        },
        await fixture("observations.pdf"),
      );
      await expect.poll(() => pageText(2), { timeout: 30_000 }).toContain("Repeated observation");
      await expect(back).toBeVisible();
      // It is reading material, not a file sent with the next message.
      expect(
        await browser.evaluate(
          () => document.querySelector('[contenteditable="true"]')?.textContent ?? "",
        ),
      ).not.toContain("Observations");

      // The reader keeps the place: page 2, after it has settled.
      await browser.evaluate(() => {
        document.querySelector('[data-pdf-page="2"]')!.scrollIntoView({ block: "start" });
        return null;
      });
      await expect.poll(shownPage).toBe(2);
      // Written once the scroll settles; pages count from 0 there.
      await expect
        .poll(() =>
          browser.evaluate(() =>
            Object.keys(localStorage).some(
              (key) =>
                key.includes("scion:pdf-position") &&
                (localStorage.getItem(key) ?? "").includes('"page":1'),
            ),
          ),
        )
        .toBe(true);
      await back.click();

      // The composer's attachment menu takes a PDF the same way.
      await browser.evaluate(
        (encoded: string) => {
          const input = document.querySelector<HTMLInputElement>(
            'input[type="file"][multiple]:not([accept])',
          )!;
          const transfer = new DataTransfer();
          transfer.items.add(
            new File([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], "Treated.pdf", {
              type: "application/pdf",
            }),
          );
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
          return null;
        },
        await fixture("treated.pdf"),
      );
      await expect.poll(() => pageText(2), { timeout: 30_000 }).toContain("0.3 percent");
      await back.click();
      await expect(screen.getByRole("button", "Observations.pdf")).toBeVisible();
      await expect(screen.getByRole("button", "Treated.pdf")).toBeVisible();

      // Opening it again returns to page 2, and so does a reload of the whole window.
      await screen.getByRole("button", "Observations.pdf").click();
      await expect.poll(shownPage).toBe(2);
      await app.screenshot(`research-paper-import-${language}`);
      await browser.reload();
      await t3.open(thread);
      const toggle = screen.getByRole("button", {
        name: new RegExp(`^${label("Toggle right panel", "切换右侧面板")}`),
      });
      if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
      await expect.poll(() => pageText(2), { timeout: 30_000 }).toContain("Repeated observation");
      await expect.poll(shownPage).toBe(2);
    },
  );
