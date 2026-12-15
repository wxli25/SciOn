import type {
  PullRequestCheck,
  PullRequestCheckStatus,
  PullRequestState,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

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
