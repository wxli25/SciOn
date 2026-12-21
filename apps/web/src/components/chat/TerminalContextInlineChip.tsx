import { useGT } from "gt-react";
import { TerminalIcon } from "lucide-react";

import type { ContextPresentationCapability } from "../contextPresentationRegistry";
import { ContextChipPopover, ContextChipShell } from "../contextChipParts";

interface TerminalContextInlineChipProps {
  terminalLabel: string;
  lineStart: number;
  lineEnd: number;
  text: string;
  detailsMode: ContextPresentationCapability["details"];
}

/** A terminal excerpt an older message was sent with; conversations no longer capture them. */
export function TerminalContextInlineChip(props: TerminalContextInlineChipProps) {
  const { terminalLabel, lineStart, lineEnd, text, detailsMode } = props;
  const gt = useGT();
  const label =
    lineStart === lineEnd
      ? gt("{terminalLabel} line {lineStart}", { terminalLabel, lineStart })
      : gt("{terminalLabel} lines {lineStart}-{lineEnd}", {
          terminalLabel,
          lineStart,
          lineEnd,
        });

  if (text.length > 0 && detailsMode === "popover") {
    return (
      <ContextChipPopover
        kind="terminal"
        icon={<TerminalIcon />}
        label={label}
        accessibleLabel={gt("Terminal excerpt, {label}", { label })}
      >
        <div className="overflow-hidden rounded-md border border-border/70 bg-background/80">
          <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
            <TerminalIcon className="size-4 shrink-0 text-success" aria-hidden />
            <span className="min-w-0 truncate text-sm font-medium text-foreground">
              {terminalLabel}
            </span>
            <span className="ml-auto shrink-0 text-secondary-label text-xs">
              {lineStart === lineEnd
                ? gt("Line {lineStart}", { lineStart })
                : gt("Lines {lineStart}–{lineEnd}", { lineStart, lineEnd })}
            </span>
          </div>
          <pre
            className="max-h-80 overflow-auto whitespace-pre bg-muted p-3 font-mono text-foreground text-xs leading-relaxed outline-none [tab-size:4] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={gt("Captured terminal output")}
            tabIndex={0}
          >
            {text}
          </pre>
        </div>
      </ContextChipPopover>
    );
  }

  return (
    <ContextChipShell
      kind="terminal"
      icon={<TerminalIcon />}
      label={label}
      aria-label={gt("Terminal excerpt, {label}", { label })}
      tooltip={detailsMode === "none" ? undefined : text}
    />
  );
}
