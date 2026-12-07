import { expect, it } from "vite-plus/test";
import type { ResearchMaterials } from "@t3tools/contracts";
import { noteCatalog } from "./NoteCatalog.ts";

const paperId = "a".repeat(64);
const note = (index: number, text: string, paper = paperId) => ({
  id: index.toString(16).padStart(64, "0"),
  passage: { paperId: paper, page: 2, start: index, text },
  comment: "Remark " + index,
});
const link = (saved: { id: string }, paper: { title: string }) => paper.title + "#" + saved.id;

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
  const first = noteCatalog(materials, 0, link);
  expect(first).toMatchObject({ total: 5, nextOffset: 2 });
  expect(first.notes.map((entry) => entry.start)).toEqual([0, 1]);
  const rest = noteCatalog(materials, first.nextOffset!, link);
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
  expect(noteCatalog(materials, 9, link)).toEqual({ total: 5, notes: [], nextOffset: null });
  // One oversized note still arrives alone instead of stalling the listing.
  const large = {
    ...materials,
    notes: [{ ...note(0, "x".repeat(8000)), comment: "y".repeat(8000) }],
  };
  expect(noteCatalog(large, 0, () => "z".repeat(9000)).notes).toHaveLength(1);
});
