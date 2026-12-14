import type {
  PullRequestActor,
  PullRequestCheck,
  PullRequestCheckStatus,
  PullRequestChecksState,
  PullRequestState,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { useState } from "react";

import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";

import {
  PULL_REQUEST_STATE_PRESENTATION,
  type PullRequestStatePresentation,
  type PullRequestGlyphIcon,
} from "./pullRequestIcons";

export function resolvePullRequestState(
  input: {
    readonly state: PullRequestState;
    readonly isDraft: boolean;
  },
  resolve: MessageResolver = m,
): PullRequestStatePresentation {
  const key = input.state === "open" && input.isDraft ? "draft" : input.state;
  const presentation = PULL_REQUEST_STATE_PRESENTATION[key];
  return { ...presentation, label: resolve(presentation.label) };
}

export interface PullRequestConflictPresentation {
  readonly label: string;
  readonly toneClassName: string;
  readonly Icon: PullRequestGlyphIcon;
}

export function pullRequestChecksState(
  checks: ReadonlyArray<PullRequestCheck>,
): PullRequestChecksState | null {
  if (checks.length === 0) return null;
  const statuses = new Set(checks.map((check) => check.status));
  if (statuses.has("failure") || statuses.has("cancelled")) return "failing";
  if (statuses.has("pending") || statuses.has("action-required")) return "pending";
  return statuses.has("success") ? "passing" : null;
}

export function PullRequestActorAvatar({
  actor,
  className,
}: {
  actor: PullRequestActor | null;
  className?: string;
}) {
  const login = actor?.login ?? "ghost";
  const avatarUrl = actor?.avatarUrl ?? null;
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  return avatarUrl === null || failedAvatarUrl === avatarUrl ? (
    <span
      aria-hidden
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-medium text-muted-foreground",
        className,
      )}
    >
      {[...login][0]?.toUpperCase()}
    </span>
  ) : (
    <img
      aria-hidden
      alt=""
      src={avatarUrl}
      loading="lazy"
      className={cn("size-4 shrink-0 rounded-full bg-muted object-cover", className)}
      onError={() => setFailedAvatarUrl(avatarUrl)}
    />
  );
}

/** The short label beside the checks icon; null when every check passed. */
export function pullRequestChecksCountLabel(
  checks: ReadonlyArray<PullRequestCheck>,
  resolve: MessageResolver = m,
): string | null {
  const count = (statuses: ReadonlyArray<PullRequestCheckStatus>) =>
    checks.filter((check) => statuses.includes(check.status)).length;
  const failed = count(["failure", "cancelled"]);
  if (failed > 0) {
    return resolve(
      msg("{count, plural, one {{count} failed} other {{count} failed}}", { count: failed }),
    );
  }
  const awaitingAction = count(["action-required"]);
  if (awaitingAction > 0) {
    return resolve(
      msg("{count, plural, one {{count} awaiting action} other {{count} awaiting action}}", {
        count: awaitingAction,
      }),
    );
  }
  const running = count(["pending"]);
  if (running > 0) {
    return resolve(
      msg("{count, plural, one {{count} running} other {{count} running}}", { count: running }),
    );
  }
  return null;
}
