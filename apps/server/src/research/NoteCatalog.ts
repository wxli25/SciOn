import type {
  AnswerExcerpt,
  PaperPassage,
  ResearchMaterials,
  ResearchNote,
  ResearchPaper,
} from "@t3tools/contracts";

/** Excerpts, remarks and their links share one budget, so a single tool result stays readable. */
const BATCH_CHARS = 20_000;
const BATCH_NOTES = 40;

/**
 * One batch of a subject's saved notes for an agent, oldest first. A note from a paper names the
 * paper; a note from an answer names the agent that wrote it and lists the passages it cited.
 */
export function noteCatalog(
  materials: ResearchMaterials,
  offset: number,
  links: {
    /** `noteId` is set for the note's own excerpt, not for evidence under an answer. */
    readonly paper: (passage: PaperPassage, paper: ResearchPaper, noteId?: string) => string;
    readonly answer: (answer: AnswerExcerpt) => string;
  },
) {
  const papers = new Map(materials.papers.map((paper) => [paper.id, paper]));
  const excerpt = (passage: PaperPassage, noteId?: string) => {
    const paper = papers.get(passage.paperId);
    return {
      paperId: passage.paperId,
      page: passage.page,
      start: passage.start,
      quote: passage.text,
      // A note outlives its paper link; without the link there is no page to open.
      ...(paper ? { paper: paper.title, sourceLink: links.paper(passage, paper, noteId) } : {}),
    };
  };
  const size = (source: { quote: string; sourceLink?: string }) =>
    source.quote.length + (source.sourceLink?.length ?? 0);
  const describe = (note: ResearchNote) => {
    if ("passage" in note)
      return {
        id: note.id,
        ...excerpt(note.passage, note.id),
        remark: note.comment,
        ...(note.conditions ? { conditions: note.conditions } : {}),
        // Kept apart: these are an agent's reading of the paper, not the user's words.
        ...(note.agentConditions
          ? {
              conditionsAddedByAgent: note.agentConditions.text,
              conditionsAgent: note.agentConditions.agent || "assistant",
            }
          : {}),
        // Said only when it changes how the excerpt may be used.
        ...(note.standing === "speculated"
          ? { standing: "supposed by the authors, not reported as a finding" }
          : {}),
        ...(note.checked ? { checkedByResearcher: true } : {}),
      };
    const { agent, model } = note.answer;
    return {
      id: note.id,
      quote: note.answer.text,
      remark: note.comment,
      answerBy: agent ? agent + (model ? ` (${model})` : "") : "assistant",
      sourceLink: links.answer(note.answer),
      evidence: note.evidence.map((passage) => excerpt(passage)),
    };
  };
  const notes = [];
  let used = 0;
  let next = offset;
  for (; next < materials.notes.length && notes.length < BATCH_NOTES; next += 1) {
    const entry = describe(materials.notes[next]!);
    const cost =
      entry.remark.length +
      ("conditions" in entry ? (entry.conditions?.length ?? 0) : 0) +
      ("conditionsAddedByAgent" in entry ? (entry.conditionsAddedByAgent?.length ?? 0) : 0) +
      size(entry) +
      (entry.evidence ?? []).reduce((sum, source) => sum + size(source), 0);
    if (notes.length > 0 && used + cost > BATCH_CHARS) break;
    used += cost;
    notes.push(entry);
  }
  return {
    total: materials.notes.length,
    notes,
    nextOffset: next < materials.notes.length ? next : null,
  };
}
