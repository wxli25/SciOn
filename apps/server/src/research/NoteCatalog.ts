import type { ResearchMaterials, ResearchNote, ResearchPaper } from "@t3tools/contracts";

/** Excerpts, remarks and their links share one budget, so a single tool result stays readable. */
const BATCH_CHARS = 20_000;
const BATCH_NOTES = 40;

/** One batch of a subject's saved notes for an agent, oldest first, with the paper each came from. */
export function noteCatalog(
  materials: ResearchMaterials,
  offset: number,
  sourceLink: (note: ResearchNote, paper: ResearchPaper) => string,
) {
  const papers = new Map(materials.papers.map((paper) => [paper.id, paper]));
  const notes = [];
  let size = 0;
  let next = offset;
  for (; next < materials.notes.length && notes.length < BATCH_NOTES; next += 1) {
    const note = materials.notes[next]!;
    const paper = papers.get(note.passage.paperId);
    const entry = {
      id: note.id,
      paperId: note.passage.paperId,
      page: note.passage.page,
      start: note.passage.start,
      quote: note.passage.text,
      remark: note.comment,
      // A note outlives its paper link; without the link there is no page to open.
      ...(paper ? { paper: paper.title, sourceLink: sourceLink(note, paper) } : {}),
    };
    const cost = entry.quote.length + entry.remark.length + (entry.sourceLink?.length ?? 0);
    if (notes.length > 0 && size + cost > BATCH_CHARS) break;
    size += cost;
    notes.push(entry);
  }
  return {
    total: materials.notes.length,
    notes,
    nextOffset: next < materials.notes.length ? next : null,
  };
}
