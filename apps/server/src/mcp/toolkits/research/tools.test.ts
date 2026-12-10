import type { ResearchMaterials } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { noteCatalog } from "../../../research/NoteCatalog.ts";
import { ResearchToolkit } from "./tools.ts";

// What the tool's result schema lets through is what the agent receives.
const encodeNotes = Schema.encodeUnknownSync(
  ResearchToolkit.tools.research_list_notes.successSchema,
);

it("hands an agent what the researcher and an agent added to a note", () => {
  const paperId = "a".repeat(64);
  const materials: ResearchMaterials = {
    papers: [{ id: paperId, title: "Observations.pdf", pages: 2, available: true }],
    notes: [
      {
        id: "1".repeat(64),
        passage: { paperId, page: 2, start: 46, text: "Signal drift decreased." },
        comment: "Why I kept it.",
        conditions: "Bench A, three runs",
        standing: "speculated",
        checked: true,
        agentConditions: { text: "Recalibrated sensor", agent: "Codex", model: "gpt-6-astra" },
        revision: "0".repeat(64),
      },
    ],
  };
  const catalog = noteCatalog(materials, 0, { paper: () => "source", answer: () => "answer" });
  const sent = encodeNotes(catalog);
  expect(sent).toMatchObject({
    total: 1,
    notes: [
      {
        remark: "Why I kept it.",
        conditions: "Bench A, three runs",
        conditionsAddedByAgent: "Recalibrated sensor",
        conditionsAgent: "Codex",
        standing: "supposed by the authors, not reported as a finding",
        checkedByResearcher: true,
      },
    ],
  });
});
