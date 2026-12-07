// @effect-diagnostics nodeBuiltinImport:off - This test verifies on-disk files across library instances.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { paperLibrary } from "./PaperLibrary.ts";

it("shares an original across subjects and restores the exact note after reopening", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-research-"));
  const state = NodePath.join(temp, "app");
  const a = NodePath.join(temp, "alpha"),
    b = NodePath.join(temp, "beta");
  try {
    await Promise.all([NodeFSP.mkdir(a), NodeFSP.mkdir(b)]);
    await NodeFSP.writeFile(NodePath.join(a, "notes.md"), "# My own notes\n\nKeep this line.\n");
    const pdf = await NodeFSP.readFile(
      new URL("../../test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    const lib = paperLibrary(state);
    const paper = await lib.import(a, "Observations.pdf", pdf);
    expect(paper.pages).toBe(2);
    await expect(lib.read(b, paper.id)).rejects.toThrow("not linked");
    expect(await lib.import(b, "Different title.pdf", pdf)).toMatchObject({ id: paper.id });
    expect(await NodeFSP.readdir(NodePath.join(state, "papers"))).toEqual([paper.id + ".pdf"]);
    expect(await NodeFSP.readdir(b)).toEqual([".scion"]);
    const passage = {
      paperId: paper.id,
      page: 2,
      start: "Signal drift decreased. Repeated observation: ".length,
      text: "Signal drift decreased.",
    };
    await expect(lib.save(a, { ...passage, page: 1 }, "")).rejects.toThrow("does not match");
    await expect(lib.save(a, { ...passage, start: 1 }, "")).rejects.toThrow("does not match");
    const comment = "Check the baseline & rerun.\n<!-- /scion-note -->";
    const [note, retry] = await Promise.all([
      lib.save(a, passage, comment),
      lib.save(a, passage, comment),
    ]);
    expect(note).toEqual(retry);
    const reopened = paperLibrary(state);
    expect(await reopened.read(a, paper.id)).toBe(pdf);
    expect(await reopened.list(a)).toEqual({
      papers: [{ ...paper, available: true }],
      notes: [note],
    });
    expect((await reopened.list(b)).notes).toEqual([]);
    expect(await NodeFSP.readFile(NodePath.join(a, "notes.md"), "utf8")).toContain(
      "Keep this line.",
    );
    const original = NodePath.join(state, "papers", paper.id + ".pdf");
    await NodeFSP.writeFile(original, "corrupt contents");
    await expect(reopened.save(a, passage, comment)).rejects.toThrow("has changed");
    await reopened.import(a, "Observations.pdf", pdf);
    expect(await reopened.read(a, paper.id)).toBe(pdf);
    await NodeFSP.unlink(original);
    expect((await reopened.list(a)).papers[0]?.available).toBe(false);
    await expect(reopened.read(a, paper.id)).rejects.toThrow("missing");
    await reopened.import(b, "Restore.pdf", pdf);
    expect((await reopened.list(a)).notes).toEqual([note]);
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});
