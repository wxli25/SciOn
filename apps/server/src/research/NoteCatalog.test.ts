import { expect, it } from "vite-plus/test";
import { MessageId, ThreadId, type ResearchMaterials } from "@t3tools/contracts";
import { noteCatalog } from "./NoteCatalog.ts";

const paperId = "a".repeat(64);
const note = (index: number, text: string, paper = paperId) => ({
  id: index.toString(16).padStart(64, "0"),
  passage: { paperId: paper, page: 2, start: index, text },
  comment: "Remark " + index,
  revision: "0".repeat(64),
});
const links = {
  paper: (passage: { start: number }, paper: { title: string }, noteId?: string) =>
    paper.title + "#" + (noteId ?? "evidence@" + passage.start),
  answer: (answer: { messageId: string }) => "answer#" + answer.messageId,
};

it("hands an agent a subject's notes in batches that name what is left", () => {
  const materials: ResearchMaterials = {
    papers: [{ id: paperId, title: "Observations.pdf", pages: 2, available: true }],
    // Three long excerpts exceed one result; the short notes after them fit together.
    notes: [
      ...[0, 1, 2].map((index) => note(index, "x".repeat(8000))),
      note(3, "Signal drift decreased."),
      note(4, "No longer linked.", "b".repeat(64)),
    ],
  };
  const first = noteCatalog(materials, 0, links);
  expect(first).toMatchObject({ total: 5, nextOffset: 2 });
  expect(first.notes.map((entry) => entry.id)).toEqual([note(0, "").id, note(1, "").id]);
  const rest = noteCatalog(materials, first.nextOffset!, links);
  expect(rest.nextOffset).toBeNull();
  expect(rest.notes.slice(1)).toEqual([
    {
      id: note(3, "").id,
      paperId,
      page: 2,
      start: 3,
      quote: "Signal drift decreased.",
      remark: "Remark 3",
      paper: "Observations.pdf",
      sourceLink: "Observations.pdf#" + note(3, "").id,
    },
    // The excerpt and remark remain evidence after the paper link is gone.
    {
      id: note(4, "").id,
      paperId: "b".repeat(64),
      page: 2,
      start: 4,
      quote: "No longer linked.",
      remark: "Remark 4",
    },
  ]);
  expect(noteCatalog(materials, 9, links)).toEqual({ total: 5, notes: [], nextOffset: null });
  // One oversized note still arrives alone instead of stalling the listing.
  const large = {
    ...materials,
    notes: [{ ...note(0, "x".repeat(8000)), comment: "y".repeat(8000) }],
  };
  expect(noteCatalog(large, 0, { ...links, paper: () => "z".repeat(9000) }).notes).toHaveLength(1);
});

it("presents a sentence saved from an answer as its agent's statement, apart from the papers", () => {
  const answer = {
    threadId: ThreadId.make("main"),
    messageId: MessageId.make("message-1"),
    text: "Drift fell after recalibration.",
    start: 10,
    end: 41,
    prefix: "",
    suffix: "",
    agent: "Codex",
    model: "gpt-6-astra",
  };
  const cited = { paperId, page: 2, start: 46, text: "Signal drift decreased." };
  const saved = (index: number, by: Partial<typeof answer>, evidence = [cited]) => ({
    id: index.toString(16).padStart(64, "0"),
    answer: { ...answer, ...by },
    evidence,
    comment: "",
    revision: "0".repeat(64),
  });
  const materials: ResearchMaterials = {
    papers: [{ id: paperId, title: "Observations.pdf", pages: 2, available: true }],
    notes: [
      { ...saved(1, {}, [cited, { ...cited, paperId: "b".repeat(64) }]), comment: "Check." },
      saved(2, { agent: "", model: "" }, []),
      // The evidence counts toward the size of a batch.
      saved(3, {}, [{ ...cited, text: "x".repeat(8000) }]),
      saved(4, {}, [{ ...cited, text: "x".repeat(8000) }]),
      saved(5, {}, [{ ...cited, text: "x".repeat(8000) }]),
    ],
  };
  const { notes, nextOffset } = noteCatalog(materials, 0, links);
  expect(nextOffset).toBe(4);
  expect(notes.slice(0, 2)).toEqual([
    {
      id: saved(1, {}).id,
      quote: "Drift fell after recalibration.",
      remark: "Check.",
      answerBy: "Codex (gpt-6-astra)",
      sourceLink: "answer#message-1",
      evidence: [
        {
          paperId,
          page: 2,
          start: 46,
          quote: "Signal drift decreased.",
          paper: "Observations.pdf",
          sourceLink: "Observations.pdf#evidence@46",
        },
        { paperId: "b".repeat(64), page: 2, start: 46, quote: "Signal drift decreased." },
      ],
    },
    {
      id: saved(2, {}).id,
      quote: "Drift fell after recalibration.",
      remark: "",
      answerBy: "assistant",
      sourceLink: "answer#message-1",
      evidence: [],
    },
  ]);
});
