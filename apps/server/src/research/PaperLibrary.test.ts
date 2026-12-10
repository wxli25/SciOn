// @effect-diagnostics nodeBuiltinImport:off - This test verifies on-disk files across library instances.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ResearchErrorText,
  ThreadId,
} from "@t3tools/contracts";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import { paperExplanationContext } from "./PaperExplanation.ts";
import { noteContent, paperLibrary } from "./PaperLibrary.ts";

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
    await expect(lib.readPage(b, paper.id, 2)).rejects.toThrow("not linked");
    await expect(lib.readPage(a, paper.id, 3)).rejects.toThrow("outside this PDF");
    const page = await lib.readPage(a, paper.id, 2, 46, "Signal drift decreased.");
    expect(page.text.indexOf("Signal drift decreased.")).toBe(0);
    expect(page.text.lastIndexOf("Signal drift decreased.")).toBe(46);
    expect(await lib.readPage(a, paper.id, 2, 46)).toMatchObject({
      offset: 46,
      text: "Signal drift decreased.",
      nextOffset: null,
    });
    await NodeFSP.writeFile(NodePath.join(a, "subject.md"), "Study the drift baseline.");
    const subject = { id: ProjectId.make("alpha"), title: "Drift", workspaceRoot: a };
    const citation = {
      version: 1 as const,
      environmentId: EnvironmentId.make("test"),
      threadId: ThreadId.make("main"),
      paper: { projectId: subject.id, paperId: paper.id, page: 2, title: "Untrusted title" },
      text: "Signal drift decreased.",
      start: 46,
      end: 69,
      prefix: "",
      suffix: "",
      explainIn: "zh",
    };
    const context = await paperExplanationContext(state, subject, citation);
    expect(context).toContain("in zh");
    const materials = JSON.parse(context.split("\n").at(-1)!);
    expect(materials).toMatchObject({
      paper: paper.title,
      paperId: paper.id,
      subjectDescription: "Study the drift baseline.",
      page: 2,
      pageText: page.text,
    });
    expect(collectAssistantCitations(materials.sourceLink)[0]?.citation).toEqual({
      ...citation,
      explainIn: undefined,
      paper: { ...citation.paper, title: paper.title },
    });
    await expect(
      paperExplanationContext(state, { ...subject, id: ProjectId.make("beta") }, citation),
    ).rejects.toThrow("different subject");
    // A subject is told a paper is new once; importing it again only restores the original.
    expect(await lib.importPaper(b, "Different title.pdf", pdf)).toMatchObject({
      paper: { id: paper.id },
      added: true,
    });
    expect((await lib.importPaper(b, "Different title.pdf", pdf)).added).toBe(false);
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
    expect((await reopened.importPaper(a, "Observations.pdf", pdf)).added).toBe(false);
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

it("keeps a sentence from an answer with the cited passages that match their PDF", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-research-"));
  const state = NodePath.join(temp, "app");
  const root = NodePath.join(temp, "alpha");
  try {
    await NodeFSP.mkdir(root);
    const pdf = await NodeFSP.readFile(
      new URL("../../test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    const lib = paperLibrary(state);
    const paper = await lib.import(root, "Observations.pdf", pdf);
    const answer = {
      threadId: ThreadId.make("main"),
      messageId: MessageId.make("message:provider:codex:native-item:msg_1"),
      text: "Drift fell\nafter recalibration.",
      start: 4,
      end: 35,
      prefix: "The ",
      suffix: " Next",
      agent: "Codex",
      model: "gpt-6-astra",
    };
    const cited = { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." };
    // A repeated link is kept once. A passage at the wrong place, or of a paper this subject
    // does not hold, is not evidence.
    const note = await lib.saveAnswer(
      root,
      answer,
      [cited, cited, { ...cited, start: 1 }, { ...cited, paperId: "f".repeat(64) }],
      "Verify & rerun.",
    );
    expect(note).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      answer,
      evidence: [cited],
      comment: "Verify & rerun.",
      revision: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await lib.saveAnswer(root, answer, [], "Verify & rerun.")).toEqual(note);
    const excerpt = await lib.save(root, cited, "");
    // Both kinds of note come back in the order they were saved.
    expect((await paperLibrary(state).list(root)).notes).toEqual([note, excerpt]);
    const file = await NodeFSP.readFile(NodePath.join(root, "notes.md"), "utf8");
    expect(file).toContain("### Answer by Codex (gpt-6-astra)\n");
    expect(file).toContain("> Drift fell\n> after recalibration.\n\nVerify &amp; rerun.\n");
    expect(file).toContain(
      "Paper passages cited next to it:\n- Observations.pdf · p. 2: Signal drift decreased.\n",
    );

    // What the researcher wrote can be changed; the excerpt and the note's id stay.
    const notesFile = NodePath.join(root, "notes.md");
    await NodeFSP.writeFile(notesFile, "# My notes\n" + file + "\nMy own paragraph.\n");
    const edited = await lib.update(root, excerpt.id, excerpt.revision, {
      comment: "Holds only <!-- on bench A",
      conditions: " Bench A, three runs ",
      standing: "speculated",
      checked: true,
    });
    expect(edited).toEqual({
      id: excerpt.id,
      passage: cited,
      comment: "Holds only <!-- on bench A",
      conditions: "Bench A, three runs",
      standing: "speculated",
      checked: true,
      revision: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(edited.revision).not.toBe(excerpt.revision);
    expect((await lib.list(root)).notes).toEqual([note, edited]);
    const rewritten = await NodeFSP.readFile(notesFile, "utf8");
    expect(rewritten.startsWith("# My notes\n")).toBe(true);
    expect(rewritten.endsWith("\nMy own paragraph.\n")).toBe(true);
    expect(rewritten).toContain(
      "Conditions: Bench A, three runs\n\nSupposed by the authors, not reported as a finding.\n\nChecked against the paper.\n",
    );
    // An edit made from an older copy is refused, and so is one after the file was edited by hand.
    await expect(
      lib.update(root, excerpt.id, excerpt.revision, { comment: "Stale" }),
    ).rejects.toThrow("has changed");
    await NodeFSP.writeFile(notesFile, rewritten.replace("Verify &amp; rerun.", "Rerun done."));
    const byHand = (await lib.list(root)).notes[0]!;
    expect(byHand).toMatchObject({ id: note.id, comment: "Rerun done." });
    await expect(lib.remove(root, note.id, note.revision)).rejects.toThrow("has changed");
    // Clearing the remarks leaves the plain excerpt.
    const cleared = await lib.update(root, excerpt.id, edited.revision, { comment: "" });
    expect(cleared).toEqual({
      id: excerpt.id,
      passage: cited,
      comment: "",
      revision: cleared.revision,
    });
    // Removing a note takes its heading and its source list, and nothing written by hand.
    await lib.remove(root, note.id, byHand.revision);
    await lib.remove(root, note.id, byHand.revision);
    expect((await lib.list(root)).notes).toEqual([cleared]);
    const remaining = await NodeFSP.readFile(notesFile, "utf8");
    expect(remaining).not.toContain("Answer by");
    expect(remaining).not.toContain("Paper passages cited next to it");
    expect(remaining.startsWith("# My notes\n")).toBe(true);
    expect(remaining.endsWith("\nMy own paragraph.\n")).toBe(true);
    await expect(lib.update(root, note.id, byHand.revision, { comment: "" })).rejects.toThrow(
      "no longer",
    );
    await expect(lib.saveAnswer(root, { ...answer, text: "  " }, [], "")).rejects.toThrow(
      "Select text",
    );
    await expect(lib.saveAnswer(root, { ...answer, end: 4 }, [], "")).rejects.toThrow(
      "Select text",
    );
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});

it("tells a file that is not a PDF from a PDF it cannot read", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-research-"));
  try {
    const lib = paperLibrary(NodePath.join(temp, "app"));
    const encode = (text: string) => Buffer.from(text).toString("base64");
    await expect(lib.import(temp, "Notes.pdf", encode("not a PDF"))).rejects.toThrow(
      ResearchErrorText.notPdf,
    );
    await expect(lib.import(temp, "Broken.pdf", encode("%PDF-1.7\nbroken"))).rejects.toThrow(
      ResearchErrorText.pdfUnreadable,
    );
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});

it("names a password as the reason and keeps a page without text readable", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-research-"));
  try {
    const lib = paperLibrary(NodePath.join(temp, "app"));
    const fixture = (name: string) =>
      NodeFSP.readFile(new URL(`../../test/fixtures/research/${name}`, import.meta.url), "base64");
    await expect(lib.import(temp, "Locked.pdf", await fixture("locked.pdf"))).rejects.toThrow(
      ResearchErrorText.pdfPassword,
    );
    // A scanned page has no text layer: the paper still opens and the page reads as empty.
    const scanned = await lib.import(temp, "Scanned.pdf", await fixture("textless.pdf"));
    expect(scanned.pages).toBe(1);
    expect(await lib.readPage(temp, scanned.id, 1)).toMatchObject({ text: "", nextOffset: null });
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});

it("puts a note into a second subject with its own remark and a copy that travels with the folder", async () => {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-research-"));
  const state = NodePath.join(temp, "app");
  const a = NodePath.join(temp, "alpha"),
    b = NodePath.join(temp, "beta"),
    carried = NodePath.join(temp, "carried");
  try {
    await NodeFSP.mkdir(a);
    await NodeFSP.mkdir(b);
    const pdf = await NodeFSP.readFile(
      new URL("../../test/fixtures/research/observations.pdf", import.meta.url),
      "base64",
    );
    const lib = paperLibrary(state);
    const paper = await lib.import(a, "Observations.pdf", pdf);
    const cited = { paperId: paper.id, page: 2, start: 46, text: "Signal drift decreased." };
    const saved = await lib.save(a, cited, "Why alpha keeps it.");
    const excerpt = await lib.update(a, saved.id, saved.revision, {
      comment: "Why alpha keeps it.",
      conditions: "Bench A",
      checked: true,
    });
    const answer = await lib.saveAnswer(
      a,
      {
        threadId: ThreadId.make("main"),
        messageId: MessageId.make("message-1"),
        text: "Drift fell.",
        start: 0,
        end: 11,
        prefix: "",
        suffix: "",
        agent: "Codex",
        model: "gpt-6-astra",
      },
      [cited],
      "",
    );

    // The other subject gets the same note with the evidence and conditions, and an empty remark.
    const linked = await lib.link(a, excerpt.id, b, "Alpha");
    expect(linked).toEqual({
      id: excerpt.id,
      passage: cited,
      comment: "",
      conditions: "Bench A",
      checked: true,
      origin: { subject: "Alpha", revision: excerpt.revision },
      revision: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    // Linking again changes nothing, and the paper it quotes is linked there once.
    expect(await lib.link(a, excerpt.id, b, "Alpha")).toEqual(linked);
    await lib.link(a, answer.id, b, "Alpha");
    const there = await lib.list(b);
    expect(there.papers).toEqual([{ ...paper, available: true }]);
    expect(there.notes.map((note) => note.id)).toEqual([excerpt.id, answer.id]);
    expect(there.notes[1]).toMatchObject({ evidence: [cited], origin: { subject: "Alpha" } });
    expect((await lib.heldNotes(b)).map((note) => note.id)).toEqual([excerpt.id, answer.id]);
    // A fresh copy says the same as its source, whatever each subject remarks on it.
    expect(noteContent(linked)).toBe(noteContent(excerpt));
    const file = await NodeFSP.readFile(NodePath.join(b, "notes.md"), "utf8");
    expect(file).toContain("### Observations.pdf · p. 2\n");
    expect(file).toContain('Linked from the subject "Alpha".');
    expect(file).toContain("- Observations.pdf · p. 2: Signal drift decreased.\n");

    // Each subject keeps its own remark; the id and the origin stay through an edit.
    const remarked = await lib.update(b, excerpt.id, linked.revision, {
      comment: "Why beta keeps it.",
      conditions: "Bench A",
      checked: true,
    });
    expect(remarked).toMatchObject({ id: excerpt.id, comment: "Why beta keeps it." });
    expect(remarked.origin).toEqual(linked.origin);
    expect((await lib.list(a)).notes[0]).toEqual(excerpt);

    // Only the remark differs so far. Once the second subject narrows the conditions the copies
    // say different things, and the first subject can take that version: it gets the conditions
    // and keeps its own remark.
    expect(noteContent(remarked)).toBe(noteContent(excerpt));
    const narrowed = await lib.update(b, excerpt.id, remarked.revision, {
      comment: "Why beta keeps it.",
      conditions: "Bench B",
      checked: true,
    });
    expect(noteContent(narrowed)).not.toBe(noteContent(excerpt));
    await expect(lib.link(b, excerpt.id, a, "Beta", "0".repeat(64))).rejects.toThrow(
      ResearchErrorText.noteChanged,
    );
    const taken = await lib.link(b, excerpt.id, a, "Beta", excerpt.revision);
    expect(taken).toMatchObject({
      id: excerpt.id,
      comment: excerpt.comment,
      conditions: "Bench B",
      checked: true,
    });
    expect(taken.origin).toBeUndefined();
    expect(noteContent(taken)).toBe(noteContent(narrowed));
    expect((await lib.list(b)).notes[0]).toEqual(narrowed);

    // The second subject's folder, carried away alone and opened by a fresh library, still has
    // the evidence and its own remark; deleting the note in the first subject does not reach it.
    await NodeFSP.cp(b, carried, { recursive: true });
    await lib.remove(a, excerpt.id, taken.revision);
    expect((await paperLibrary(state).list(carried)).notes[0]).toEqual(narrowed);
    expect((await lib.list(b)).notes[0]).toEqual(narrowed);
    await expect(lib.link(a, excerpt.id, b, "Alpha")).rejects.toThrow("no longer");
  } finally {
    await NodeFSP.rm(temp, { recursive: true, force: true });
  }
});
