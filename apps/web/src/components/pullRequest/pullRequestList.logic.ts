import type {
  EnvironmentId,
  PullRequestListEntry,
  PullRequestListProjectError,
  PullRequestListResult,
  ProjectId,
  PullRequestActor,
  PullRequestDiffStat,
  PullRequestLabel,
  PullRequestListCursors,
  PullRequestState,
} from "@t3tools/contracts";

import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { foldPullRequestCompletionSearch } from "@t3tools/shared/pullRequestComposerTrigger";

export interface EnvironmentPullRequestEntry extends PullRequestListEntry {
  readonly environmentId: EnvironmentId;
}

export interface EnvironmentPullRequestStat extends PullRequestDiffStat {
  readonly environmentId: EnvironmentId;
}

export interface EnvironmentPullRequestError extends PullRequestListProjectError {
  readonly environmentId: EnvironmentId;
}

export type PullRequestGroupKey = "reviewRequested" | "authored" | "others";

export interface PullRequestGroup<Entry extends PullRequestListEntry = PullRequestListEntry> {
  readonly key: PullRequestGroupKey;
  readonly label: string;
  readonly entries: ReadonlyArray<Entry>;
}

export interface PullRequestAuthorFacet {
  readonly actor: PullRequestActor;
  readonly count: number;
  readonly mergedCount: number;
}

export interface PullRequestLabelFacet extends PullRequestLabel {
  readonly count: number;
}

export type PullRequestViewers = PullRequestListResult["viewers"];

export function matchesPullRequestQuery(entry: PullRequestListEntry, query: string): boolean {
  const normalizedQuery = foldPullRequestCompletionSearch(query.trim());
  if (normalizedQuery.length === 0) return true;
  const haystack = foldPullRequestCompletionSearch(
    `#${entry.number} ${entry.title} ${entry.repository} ${entry.headBranch} ${entry.author?.login ?? ""}`,
  );
  return normalizedQuery.split(/\s+/u).every((term) => haystack.includes(term));
}

export interface PullRequestStatsTarget {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly refs: ReadonlyArray<{
      readonly projectId: ProjectId;
      readonly host: string;
      readonly repository: string;
      readonly number: number;
    }>;
  };
}

export interface PullRequestStatsBatch extends PullRequestStatsTarget {
  readonly keys: ReadonlySet<string>;
}

export type PullRequestStatsPolicy = "visible" | "eager";

export interface PullRequestStatsScope {
  readonly key: string;
  readonly policy: PullRequestStatsPolicy;
}

export type PullRequestDiffStats = ReadonlyMap<
  string,
  { readonly additions: number; readonly deletions: number }
>;

export interface MergedPullRequestList {
  readonly viewers: PullRequestViewers;
  readonly providers: PullRequestListResult["providers"];
  readonly entries: ReadonlyArray<EnvironmentPullRequestEntry>;
  readonly errors: ReadonlyArray<EnvironmentPullRequestError>;
  readonly truncated: boolean;
  readonly nextCursors: Readonly<Record<string, PullRequestListCursors>>;
  readonly truncatedEnvironments: ReadonlyArray<string>;
}

export function mergePullRequestLists(
  answers: ReadonlyArray<readonly [EnvironmentId, PullRequestListResult]>,
): MergedPullRequestList | null {
  if (answers.length === 0) return null;
  const viewers: Record<string, string> = {};
  const truncatedEnvironments = new Set<string>();
  const providers = new Map<string, PullRequestListResult["providers"][number]>();
  const entries = new Map<string, EnvironmentPullRequestEntry>();
  const errors: EnvironmentPullRequestError[] = [];
  const nextCursors: Record<string, PullRequestListCursors> = {};
  let truncated = false;
  for (const [environmentId, answer] of answers) {
    for (const [host, login] of Object.entries(answer.viewers)) {
      viewers[`${environmentId} ${host}`] = login;
    }
    for (const provider of answer.providers) {
      const held = providers.get(provider.host);
      providers.set(
        provider.host,
        held === undefined
          ? provider
          : {
              ...(held.configured ? held : provider),
              projectCount: held.projectCount + provider.projectCount,
              searchesOnHost: held.searchesOnHost && provider.searchesOnHost,
              configured: held.configured || provider.configured,
            },
      );
    }
    for (const entry of answer.entries) {
      const held = entries.get(entry.url);
      // The first environment to answer keeps a pull request that several of them read.
      if (
        held === undefined ||
        (held.environmentId === environmentId && entry.updatedAt > held.updatedAt)
      ) {
        entries.set(entry.url, { ...entry, environmentId });
      }
    }
    errors.push(...answer.errors.map((error) => ({ ...error, environmentId })));
    truncated ||= answer.truncated;
    if (answer.truncated) truncatedEnvironments.add(environmentId);
    if (Object.keys(answer.nextCursors).length > 0) {
      nextCursors[environmentId] = { ...nextCursors[environmentId], ...answer.nextCursors };
    }
  }
  return {
    viewers,
    providers: [...providers.values()],
    entries: [...entries.values()].toSorted(comparePullRequestsByRecency),
    errors,
    truncated,
    nextCursors,
    truncatedEnvironments: [...truncatedEnvironments],
  };
}

export interface PullRequestPartitionsSnapshot {
  readonly authored: ReadonlyArray<EnvironmentPullRequestEntry>;
  readonly reviewing: ReadonlyArray<EnvironmentPullRequestEntry>;
}

export function findScopedProject<
  Project extends { readonly id: string; readonly environmentId: string },
>(
  projects: ReadonlyArray<Project>,
  environmentId: string | null | undefined,
  projectId: string | undefined,
): Project | undefined {
  if (projectId === undefined) return undefined;
  const matches = projects.filter((project) => project.id === projectId);
  if (environmentId === null || environmentId === undefined) {
    return matches.length === 1 ? matches[0] : undefined;
  }
  return matches.find((project) => project.environmentId === environmentId);
}

/** Host search also matches bodies and commits absent from visible row fields. */
function scorePullRequestMatch(entry: PullRequestListEntry, query: string): number {
  const needle = foldPullRequestCompletionSearch(query.trim());
  if (needle.length === 0) return 0;
  const number = needle.replace(/^#/u, "");
  if (String(entry.number) === number) return 100;

  const title = foldPullRequestCompletionSearch(entry.title);
  const terms = needle.split(/\s+/u).filter((term) => term.length > 0);
  if (title === needle) return 90;
  if (title.includes(needle)) return 80;
  if (terms.length > 1 && terms.every((term) => title.includes(term))) return 70;
  if (foldPullRequestCompletionSearch(entry.headBranch).includes(needle)) return 60;
  if (foldPullRequestCompletionSearch(entry.author?.login ?? "").includes(needle)) return 50;
  if (foldPullRequestCompletionSearch(entry.repository).includes(needle)) return 40;
  if (terms.some((term) => title.includes(term))) return 30;
  return 10;
}

export function rankPullRequestMatches<Entry extends PullRequestListEntry>(
  entries: ReadonlyArray<Entry>,
  query: string,
): ReadonlyArray<Entry> {
  if (query.trim().length === 0) return entries;
  return entries.toSorted((left, right) => {
    const byScore = scorePullRequestMatch(right, query) - scorePullRequestMatch(left, query);
    return byScore !== 0 ? byScore : comparePullRequestsByRecency(left, right);
  });
}

function comparePullRequestsByRecency(left: PullRequestListEntry, right: PullRequestListEntry) {
  const leftUpdated = toSortableTimestamp(left.updatedAt);
  const rightUpdated = toSortableTimestamp(right.updatedAt);
  const measured = Number(leftUpdated === null) - Number(rightUpdated === null);
  if (measured !== 0) return measured;
  if (leftUpdated === null || rightUpdated === null) return 0;
  return rightUpdated - leftUpdated;
}

export interface PullRequestListOverride {
  readonly state: PullRequestState;
  readonly isDraft?: boolean;
  readonly updatedAt: string;
  readonly token: number;
  readonly at: number;
  /** Set when the host reported this state, so a newer row can outrank it. */
  readonly fromReply?: true;
  readonly observedAt?: number;
}

export type PullRequestQuickAction = "close" | "merge" | "ready" | "reopen";
