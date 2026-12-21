import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useStableCallback } from "~/hooks/useStableCallback";

import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { FolderGit2Icon } from "lucide-react";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { useUiStateStore } from "../uiStateStore";
import {
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  type ThreadStatusPill,
  useSidebarRowSubscriptionLease,
} from "./Sidebar.logic";

import type { SidebarThreadSummary } from "../types";
import { formatWorktreePathForDisplay } from "../worktreeCleanup";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function ThreadWorktreeIndicator({
  thread,
}: {
  thread: Pick<SidebarThreadSummary, "id" | "branch" | "worktreePath">;
}) {
  const gt = useGT();
  const worktreePath = thread.worktreePath?.trim();
  if (!worktreePath) {
    return null;
  }

  const displayPath = formatWorktreePathForDisplay(worktreePath);
  const tooltip = thread.branch
    ? gt("Worktree: {path} ({branch})", { path: displayPath, branch: thread.branch })
    : gt("Worktree: {path}", { path: displayPath });

  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={tooltip}
          data-testid={`thread-worktree-${thread.id}`}
          className="inline-flex items-center justify-center"
        />
      }
      side="top"
      label={tooltip}
    >
      <FolderGit2Icon className="size-3.5 shrink-0 text-icon-muted" />
    </SharedTooltipTrigger>
  );
}

function ThreadStatusLabel({
  status,
  compact = false,
}: {
  status: ThreadStatusPill;
  compact?: boolean;
}) {
  const m = useMessages();
  const label = m(status.label);
  if (compact) {
    return (
      <SharedTooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className={`inline-flex size-3.5 shrink-0 items-center justify-center ${status.colorClass}`}
          />
        }
        label={label}
      >
        <span
          className={`size-[9px] rounded-full ${status.dotClass} ${
            status.pulse ? "motion-safe:animate-status-pulse" : ""
          }`}
        />
      </SharedTooltipTrigger>
    );
  }

  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={label}
          className={`inline-flex items-center gap-1 text-3xs ${status.colorClass}`}
        />
      }
      label={label}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${status.dotClass} ${
          status.pulse ? "motion-safe:animate-status-pulse" : ""
        }`}
      />
      <span className="hidden md:inline">{label}</span>
    </SharedTooltipTrigger>
  );
}

export function ThreadRowLeadingStatus({ thread }: { thread: SidebarThreadSummary }) {
  const { rowRef } = useSidebarRowSubscriptionLease(false);
  // A new ref callback would detach and reattach the row, and each reattach sets lease state.
  const statusRef = useStableCallback((node: HTMLSpanElement | null) =>
    rowRef(node?.parentElement ?? null),
  );
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const threadStatus = resolveThreadStatusPill({
    thread: {
      ...thread,
      lastVisitedAt,
    },
  });

  return (
    <span
      ref={statusRef}
      className={threadStatus ? "inline-flex shrink-0 items-center gap-1.5" : "contents"}
    >
      {threadStatus ? <ThreadStatusLabel status={threadStatus} /> : null}
    </span>
  );
}

export function ThreadRowTrailingStatus({ thread }: { thread: SidebarThreadSummary }) {
  const gt = useGT();
  const environment = useEnvironment(thread.environmentId);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isRemoteThread = thread.environmentId !== primaryEnvironmentId;
  const remoteEnvLabel = environment?.label ?? null;
  const threadEnvironmentLabel = isRemoteThread
    ? (remoteEnvLabel ?? gt("Remote", { $context: "machine location" }))
    : null;
  const remoteMachine = resolveEnvironmentMachineKind(environment?.serverConfig ?? null);
  if (!isRemoteThread) {
    return null;
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {isRemoteThread ? (
        <SharedTooltipTrigger
          render={
            <span
              aria-label={threadEnvironmentLabel ?? gt("Remote", { $context: "machine location" })}
              className="inline-flex items-center justify-center"
            />
          }
          label={threadEnvironmentLabel}
        >
          <EnvironmentMachineIcon
            kind={remoteMachine}
            className="size-3 text-muted-foreground/60"
          />
        </SharedTooltipTrigger>
      ) : null}
    </span>
  );
}
