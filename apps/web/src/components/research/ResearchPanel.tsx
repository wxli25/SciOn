import { msg, useMessages } from "gt-react";
import { BookOpen, NotebookPen, Brain, type LucideIcon } from "lucide-react";
import type { ResearchPanelKind } from "~/rightPanelStore";

export const researchPanels = {
  papers: { label: msg("Papers"), empty: msg("No papers in this subject yet."), icon: BookOpen },
  notes: { label: msg("Notes"), empty: msg("No notes in this subject yet."), icon: NotebookPen },
  memory: {
    label: msg("Memory", { $context: "research subject memory" }),
    empty: msg("No memory yet."),
    icon: Brain,
  },
} satisfies Record<ResearchPanelKind, { label: string; empty: string; icon: LucideIcon }>;

export function ResearchPanel({ kind }: { kind: ResearchPanelKind }) {
  const messages = useMessages();
  const panel = researchPanels[kind];
  return (
    <section
      aria-label={messages(panel.label)}
      className="flex flex-1 items-center justify-center p-6"
    >
      <p className="text-center text-sm text-muted-foreground">{messages(panel.empty)}</p>
    </section>
  );
}
