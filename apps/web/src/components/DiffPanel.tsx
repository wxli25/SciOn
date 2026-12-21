import { T, useGT, useMessages } from "gt-react";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { useAtomValue } from "@effect/atom-react";
import type { FileDiffContentsLoader, FileDiffMetadata } from "@pierre/diffs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { ArrowRightIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { useOpenInFileManager } from "../fileManager";
import { useFileContextMenuHandler } from "../fileContextMenu";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { openDiffFilePrimaryAction, resolveDiffPathForWorkspace } from "../diffFileActions";
import {
  revisionedQuery,
  workingTreeStatusRevision,
} from "@t3tools/client-runtime/state/revisionedQuery";
import { cn } from "~/lib/utils";
import {
  type ResolvedDiffPanelSelection,
  selectThreadBranchBaseRef,
  selectThreadDiffPanelSelection,
  useDiffPanelSessionStore,
  useDiffPanelStore,
} from "../diffPanelStore";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { ChatMarkdownAssetImage } from "./chat/ChatMarkdownMedia";
import { workspaceAssetResource } from "./files/filePreviewMode";
import { useRenderedAppearance } from "../hooks/useTheme";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  buildFileDiffEntries,
  getDiffLineStat,
  getRenderablePatch,
  useDiffThemeName,
  resolveFileDiffPath,
} from "../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../lib/syntaxHighlighting";
import { LIVE_REFRESH_MIN_INTERVAL_MS, useLiveRefresh } from "../hooks/useLiveRefresh";
import { useProject, useQuietThreadProjection, useQuietThreadShell } from "../state/entities";
import { useClientSettings } from "../hooks/useSettings";
import { DiffFilePathCopyButton } from "./DiffFilePathCopyButton";
import { DiffPanelLoadingState, DiffPanelShell, type DiffPanelMode } from "./DiffPanelShell";
import { DiffStatLabel } from "./chat/DiffStatLabel";
import { AnnotatableCodeView } from "./diffs/AnnotatableCodeView";
import { getDiffHeaderClickAction } from "./diffs/diffHeaderClick";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useEnvironmentQuery, useEnvironmentQueryRefresh } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { serverEnvironment } from "../state/server";
import { reviewEnvironment } from "../state/review";
import { filesystemEnvironment } from "../state/filesystem";
import { vcsEnvironment } from "../state/vcs";
import { createGitDiffFileContentsLoader } from "../lib/diffFileContents";

import { observeIntersection } from "~/lib/observeIntersection";
import { useReviewFilePatches } from "./diffs/useReviewFilePatches";
import { DiffFileLoadingBoundary } from "./diffs/DiffFileLoadingBoundary";
import { DiffFileStatus } from "./diffs/DiffFileStatus";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import {
  threadChangedRepositories,
  threadGitRepositories,
} from "@t3tools/client-runtime/state/thread-repositories";

type DiffThemeType = "light" | "dark";
/** The selection as the panel reads it: a Git scope, which is all it can show. */
type GitDiffSelection = Exclude<ResolvedDiffPanelSelection, { kind: "turn" }>;
// A turn picked before the panel's turn view was retired reads as the default branch. The record
// keeps its turn, file and repository: nothing reads them, and nothing is written back.
const TURN_READ_AS_DEFAULT: GitDiffSelection = { kind: "branch", baseRef: null };
const THREAD_FOLDER = "__thread_folder__";
const NO_GIT_REPOSITORIES: ReturnType<typeof threadChangedRepositories> = Object.freeze([]);

const EMPTY_COLLAPSED_DIFF_FILE_KEYS: ReadonlySet<string> = new Set();

function DiffFileCollapseToggle({
  filePath,
  fileKey,
  collapsed,
  onToggle,
  load,
}: {
  filePath: string;
  fileKey: string;
  collapsed: boolean;
  load?: () => void;
  onToggle: (fileKey: string) => void;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-micro"
          variant="ghost"
          className="-ms-0.5"
          aria-label={
            collapsed
              ? gt("Expand {path}", { path: filePath })
              : gt("Collapse {path}", { path: filePath })
          }
          aria-expanded={!collapsed}
          ref={(node) => {
            if (!node || !load) return;
            return observeIntersection(
              node,
              (entry) => {
                if (entry.isIntersecting) load();
              },
              { rootMargin: "600px" },
            );
          }}
          data-diff-file-key={fileKey}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(fileKey);
          }}
        />
      }
      label={collapsed ? gt("Expand diff") : gt("Collapse diff")}
    >
      {collapsed ? (
        <ChevronRightIcon className="size-4 text-muted-foreground/80" />
      ) : (
        <ChevronDownIcon className="size-4 text-muted-foreground/80" />
      )}
    </SharedTooltipTrigger>
  );
}

function DiffFileHeaderSuffix({
  filePath,
  workspaceRoot,
  hasStat,
  error,
  truncated,
  onRetry,
}: {
  filePath: string;
  workspaceRoot: string | undefined;
  hasStat: boolean;
  error: boolean;
  truncated: boolean;
  onRetry: (path: string) => void;
}) {
  return (
    <>
      <span data-diff-copy-path className="inline-flex">
        <DiffFilePathCopyButton filePath={filePath} workspaceRoot={workspaceRoot} />
      </span>
      {hasStat ? (
        <DiffFileStatus error={error} truncated={truncated} retry={() => onRetry(filePath)} />
      ) : null}
    </>
  );
}

interface DiffPanelProps {
  mode?: DiffPanelMode;
  composerDraftTarget: ScopedThreadRef | DraftId;
  workspaceMutationId: string | null;
  visible: boolean;
}

export default function DiffPanel({
  mode = "inline",
  composerDraftTarget,
  workspaceMutationId,
  visible,
}: DiffPanelProps) {
  const gt = useGT();
  const messages = useMessages();
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const settings = useClientSettings((settings) => ({
    diffFilesCollapsed: settings.diffFilesCollapsed,
    diffIgnoreWhitespace: settings.diffIgnoreWhitespace,
    diffLayout: settings.diffLayout,
    wordWrap: settings.wordWrap,
  }));
  const diffLayout = settings.diffLayout;
  const wordWrap = settings.wordWrap;
  const diffIgnoreWhitespace = settings.diffIgnoreWhitespace;

  const routeThreadRef = useThreadRouteRef();
  const serverThread = useQuietThreadShell(routeThreadRef);
  // A new thread has no server thread yet; its draft names the checkout to diff.
  const draftThread = useComposerDraftStore((store) =>
    routeThreadRef === null && typeof composerDraftTarget === "string"
      ? store.getDraftSession(composerDraftTarget)
      : null,
  );
  const activeThread = serverThread ?? draftThread;
  const panelThreadRef =
    routeThreadRef ??
    (draftThread ? scopeThreadRef(draftThread.environmentId, draftThread.threadId) : null);
  const fileAccess = useFilesystemReadAccess(activeThread?.environmentId ?? null, messages);
  const { canReadFiles } = fileAccess;
  const activeProjectId = activeThread?.projectId ?? null;
  const activeProject = useProject(
    activeThread && activeProjectId
      ? {
          environmentId: activeThread.environmentId,
          projectId: activeProjectId,
        }
      : null,
  );
  const activeCwd = activeThread?.worktreePath ?? activeProject?.workspaceRoot;
  const serverConfig = useAtomValue(
    serverEnvironment.configValueAtom(activeThread?.environmentId ?? null),
  );
  const onFileContextMenu = useFileContextMenuHandler(activeThread?.environmentId ?? null);
  const openInFileManager = useOpenInFileManager(
    activeThread?.environmentId ?? null,
    serverConfig?.availableEditors ?? [],
  );
  const getDiffFileContents = useAtomCommand(reviewEnvironment.diffFileContents);
  const hasGitStatusTarget =
    activeThread !== null && activeThread !== undefined && activeCwd != null;
  const gitStatusQuery = useEnvironmentQuery(
    hasGitStatusTarget
      ? vcsEnvironment.status({
          environmentId: activeThread.environmentId,
          input: { cwd: activeCwd },
        })
      : null,
  );
  const activeRepositoryRoot =
    gitStatusQuery.data?.workingTree.rootPath ??
    (activeThread?.worktreePath ? undefined : activeProject?.repositoryIdentity?.rootPath);
  const storedDiffSelection = useDiffPanelStore((state) =>
    selectThreadDiffPanelSelection(state.byThreadKey, panelThreadRef),
  );
  // What the thread's folder is, once its Git status answers: null until then, and when the read
  // failed with no earlier answer, so a folder still loading or unread is neither read as a
  // repository nor called plain.
  const threadFolderIsRepo: boolean | null =
    gitStatusQuery.data !== null ? gitStatusQuery.data.isRepo : hasGitStatusTarget ? null : true;
  // The checkout the Git scopes read: the thread's folder, or a repository the thread changed.
  const repositoryStructure = useQuietThreadProjection(routeThreadRef);
  const tracksFolders = (activeProject?.trackedFolders?.length ?? 0) > 0;
  const threadWorktreePath = activeThread?.worktreePath ?? null;
  // Unchanged repositories are listed too: work done outside a turn only shows in these scopes.
  const taskFolderQuery = useEnvironmentQuery(
    visible && tracksFolders && activeThread != null && threadWorktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: activeThread.environmentId,
          input: { worktreePath: threadWorktreePath },
        })
      : null,
  );
  const projectFoldersQuery = useEnvironmentQuery(
    visible && tracksFolders && activeThread != null && threadWorktreePath === null
      ? filesystemEnvironment.listFolders({
          environmentId: activeThread.environmentId,
          input: { projectId: activeThread.projectId },
        })
      : null,
  );
  const gitRepositories = threadGitRepositories({
    changed:
      repositoryStructure === null
        ? NO_GIT_REPOSITORIES
        : threadChangedRepositories(repositoryStructure.projection),
    taskFolder: taskFolderQuery.data?.taskFolder ?? null,
    folders: projectFoldersQuery.data?.folders ?? null,
    threadCwd: activeCwd ?? null,
  });
  const [gitRepositoryPath, setGitRepositoryPath] = useState<string | null>(null);
  const gitRepository =
    gitRepositories.find((repository) => repository.repositoryPath === gitRepositoryPath) ??
    (threadFolderIsRepo === false ? (gitRepositories[0] ?? null) : null);
  const gitCwd = gitRepository?.cwd ?? activeCwd;
  // Until the folder's status answers no repository is confirmed, so none is read and no scope is
  // offered, unless one of the thread's repositories is picked. A status read that failed with
  // nothing to show is reported as one: a later read decides what the folder is.
  const isGitRepo = threadFolderIsRepo === true || gitRepository !== null;
  const isGitStatusUnresolved = threadFolderIsRepo === null && gitRepository === null;
  const isGitStatusFailed = isGitStatusUnresolved && gitStatusQuery.error !== null;
  const isGitStatusPending = isGitStatusUnresolved && !isGitStatusFailed;
  const rememberedBaseRef = useDiffPanelStore((state) =>
    selectThreadBranchBaseRef(state, panelThreadRef),
  );
  const diffSelection: GitDiffSelection =
    storedDiffSelection.kind === "turn" ? TURN_READ_AS_DEFAULT : storedDiffSelection;
  const selectedGitScope = diffSelection.kind === "unstaged" ? "unstaged" : "branch";
  const selectedBaseRef = diffSelection.kind === "branch" ? diffSelection.baseRef : null;
  const reviewSectionId = selectedGitScope;
  const collapseScopeKey = panelThreadRef
    ? `${panelThreadRef.environmentId}:${panelThreadRef.threadId}:${reviewSectionId}`
    : null;
  const codeViewMountKey = collapseScopeKey ?? reviewSectionId;
  const branchDiffPreviewInput =
    canReadFiles && isGitRepo && activeThread && gitCwd
      ? {
          cwd: gitCwd,
          ...(selectedBaseRef ? { baseRef: selectedBaseRef } : {}),
          ignoreWhitespace: diffIgnoreWhitespace,
          metadataOnly: true,
          sourceKind:
            selectedGitScope === "unstaged" ? ("working-tree" as const) : ("branch-range" as const),
        }
      : undefined;
  const canRefreshGitDiff = isGitRepo && activeThread != null && gitCwd != null;
  // The repository the preview reads; the same query as the thread folder's when they match.
  const gitCwdStatusQuery = useEnvironmentQuery(
    selectedGitScope === "unstaged" && activeThread && gitCwd
      ? vcsEnvironment.status({
          environmentId: activeThread.environmentId,
          input: { cwd: gitCwd },
        })
      : null,
  );
  const statusRevision = workingTreeStatusRevision(gitCwdStatusQuery.data);
  // Read under the workspace mutation id, so each mutation refetches the diff; the panel stays
  // mounted while hidden, so a mutation made then is already reflected when it shows.
  const branchDiffPreviewAtom =
    branchDiffPreviewInput && activeThread
      ? revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId: activeThread.environmentId,
            input: branchDiffPreviewInput,
          }),
          canRefreshGitDiff ? workspaceMutationId : undefined,
          statusRevision === undefined ? {} : { detail: statusRevision },
        )
      : null;
  const branchDiffPreview = useEnvironmentQuery(branchDiffPreviewAtom, messages);
  const branchDiffPreviewIsPending = useEnvironmentQueryRefresh(branchDiffPreviewAtom).isPending;
  const activeThreadRefreshKey = panelThreadRef
    ? `${panelThreadRef.environmentId}:${panelThreadRef.threadId}`
    : null;

  const selectedGitSource = branchDiffPreview.data?.sources.find(
    (source) => source.kind === (selectedGitScope === "unstaged" ? "working-tree" : "branch-range"),
  );
  const comparisonHeadRef =
    selectedGitSource?.headRef ??
    (gitRepository === null ? gitStatusQuery.data?.refName : null) ??
    "HEAD";
  const comparisonBaseRef =
    selectedGitSource?.baseRef ??
    selectedBaseRef ??
    gt("Automatic", { $context: "compare against the default base ref" });
  const selectedGitScopeLabel = selectedGitScope === "unstaged" ? gt("Uncommitted") : gt("Changes");
  const reviewSectionTitle = selectedGitScopeLabel;
  const refreshPreviewQuery = branchDiffPreview.refresh;
  const refreshDiffFromUserAction = refreshPreviewQuery;

  const threadFolderName = activeProject?.title ?? gt("Subject folder");
  const preview = branchDiffPreview.data;
  const selectedPatch = selectedGitSource?.diff;
  const isSelectedPatchTruncated = selectedGitSource?.truncated === true;
  const isLoadingSelectedPatch =
    branchDiffPreview.isPending &&
    (branchDiffPreview.data === null ||
      (preview?.incomplete === true && selectedGitSource?.files?.length === 0));
  const selectedPatchError = branchDiffPreview.error;
  const hasResolvedPatch = typeof selectedPatch === "string";
  const hasNoNetChanges =
    hasResolvedPatch &&
    selectedPatch.trim().length === 0 &&
    !preview?.incomplete &&
    (!selectedGitSource?.patchesDeferred || selectedGitSource.files?.length === 0);
  const lazySource =
    (selectedGitSource?.truncated || selectedGitSource?.patchesDeferred) &&
    selectedGitSource.files?.length
      ? selectedGitSource
      : null;
  const renderablePatch = getRenderablePatch(
    lazySource ? undefined : selectedPatch,
    `diff-panel:${resolvedTheme}`,
    { compactPartialHunkOffsets: true },
    messages,
  );
  const fileStats = new Map(lazySource?.files?.map((file) => [file.path, file]));
  const sourceLineStat = selectedGitSource?.files
    ? selectedGitSource.files.reduce(
        (total, file) => ({
          additions: total.additions + file.additions,
          deletions: total.deletions + file.deletions,
        }),
        { additions: 0, deletions: 0 },
      )
    : null;
  const currentLoadDiffFiles =
    activeThread && preview && selectedGitSource && canReadFiles
      ? createGitDiffFileContentsLoader(getDiffFileContents, {
          environmentId: activeThread.environmentId,
          cwd: preview.cwd,
          sourceKind: selectedGitSource.kind,
          baseRef: selectedGitSource.baseRef,
          headRef: selectedGitSource.headRef,
          cacheKey: selectedGitSource.diffHash,
        })
      : undefined;
  const loadDiffFiles: FileDiffContentsLoader = useStableCallback(async (fileDiff) => {
    if (!currentLoadDiffFiles) {
      throw new Error(gt("Diff file contents are unavailable for this selection."));
    }
    return currentLoadDiffFiles(fileDiff);
  });
  const showsComparisonTarget = canReadFiles && canRefreshGitDiff && selectedGitScope === "branch";
  const {
    isPending: areFilePatchesPending,
    fileStates,
    retry,
    requestFile,
    renderableFiles,
    remainingFileCount,
    loadNextFiles,
  } = useReviewFilePatches({
    environmentId: activeThread?.environmentId,
    cwd: branchDiffPreview.data?.cwd,
    source: lazySource,
    baseRef: lazySource?.baseRef ?? selectedBaseRef,
    ignoreWhitespace: diffIgnoreWhitespace,
    theme: resolvedTheme,
    previewInput: branchDiffPreviewInput,
    preview: renderablePatch,
  });
  const refreshBranchDiffPreview = refreshPreviewQuery;
  const diffRefreshKey = `diff:${activeThreadRefreshKey ?? ""}`;

  // The panel stays mounted while hidden, and edits made outside T3 Code bump no mutation id, so
  // showing it revalidates the diff; that also stands in for focus events missed while hidden.
  // A git diff is too costly to repeat on a timer nobody asked for. A diff read within the floor,
  // such as a mutation's refetch while hidden, already counts as that revalidation.
  useLiveRefresh(
    branchDiffPreview.data !== null && !branchDiffPreview.isPending
      ? () => {
          // A read that began after this render, as a thread switch's, is that revalidation.
          if (branchDiffPreviewIsPending()) return false;
          if (Date.now() - branchDiffPreview.dataUpdatedAt < LIVE_REFRESH_MIN_INTERVAL_MS) {
            return false;
          }
          refreshBranchDiffPreview();
          return true;
        }
      : null,
    {
      enabled: visible && canReadFiles && canRefreshGitDiff,
      key: diffRefreshKey,
      intervalMs: null,
      refreshOnShow: true,
    },
  );

  const isRefreshingDiff = branchDiffPreview.isPending || areFilePatchesPending;
  const pathOccurrences = new Map<string, number>();
  const renderableFileEntries = buildFileDiffEntries(renderableFiles).map((entry) => {
    const { fileDiff } = entry;
    // Metadata's change type can be missing or differ from the patch's; key each path's identity by path.
    const pathKey = JSON.stringify([fileDiff.prevName ?? fileDiff.name, fileDiff.name]);
    const occurrence = pathOccurrences.get(pathKey) ?? 0;
    pathOccurrences.set(pathKey, occurrence + 1);
    return { ...entry, fileKey: `${pathKey}:${occurrence}` };
  });
  const diffFileKeys = renderableFileEntries.map((file) => file.fileKey);
  const defaultCollapsedDiffFileKeys = settings.diffFilesCollapsed
    ? new Set(diffFileKeys)
    : EMPTY_COLLAPSED_DIFF_FILE_KEYS;
  const storedCollapsedDiffFileKeys = useDiffPanelSessionStore((state) =>
    collapseScopeKey ? state.collapsedFileKeysByScopeKey[collapseScopeKey] : undefined,
  );
  const collapsedDiffFileKeys = storedCollapsedDiffFileKeys ?? defaultCollapsedDiffFileKeys;
  const updateCollapsedDiffFiles = (
    update: (current: ReadonlySet<string>) => ReadonlySet<string>,
  ) => {
    if (!collapseScopeKey) return;
    useDiffPanelSessionStore
      .getState()
      .updateCollapsedFileKeys(collapseScopeKey, defaultCollapsedDiffFileKeys, update);
  };
  const renderLoadingBoundary = () =>
    remainingFileCount > 0 ? (
      <DiffFileLoadingBoundary load={loadNextFiles} count={remainingFileCount} />
    ) : null;
  const codeViewFiles = renderableFileEntries.map(({ fileDiff, fileKey, fileVersion }) => ({
    fileDiff,
    filePath: resolveFileDiffPath(fileDiff),
    fileKey,
    fileVersion,
    collapsed:
      collapsedDiffFileKeys.has(fileKey) || fileDiff.cacheKey?.endsWith(":pending") === true,
  }));
  const pendingFiles = renderableFiles.filter((file) => file.cacheKey?.endsWith(":pending"));
  const diffLineStat = sourceLineStat ?? getDiffLineStat(renderableFiles);
  // A repository's Git scope lists paths from the repository's folder, which may sit outside the
  // thread's.
  const repositoryFileTarget = (filePath: string) => {
    return gitRepository !== null
      ? { path: filePath, insideThreadFolder: false, cwd: gitRepository.cwd }
      : null;
  };
  // Uncommitted and branch changes end at the working tree, the one version that can be shown.
  const workingTreeImagePath = (filePath: string) => {
    if (!activeCwd || !isWorkspaceImagePreviewPath(filePath)) {
      return null;
    }
    if (gitRepository !== null) return resolvePathLinkTarget(filePath, gitRepository.cwd);
    const workspacePath = resolveDiffPathForWorkspace({
      filePath,
      workspaceRoot: activeCwd,
      repositoryRoot: activeRepositoryRoot,
    });
    return workspacePath === null ? null : resolvePathLinkTarget(workspacePath, activeCwd);
  };
  const imagePreviewPath = (fileDiff: FileDiffMetadata) => {
    const filePath = resolveFileDiffPath(fileDiff);
    return fileDiff.hunks.length === 0 &&
      fileDiff.type !== "deleted" &&
      workingTreeImagePath(filePath) !== null
      ? filePath
      : null;
  };
  const renderImagePreview = (filePath: string) => {
    const absolutePath = workingTreeImagePath(filePath);
    if (!panelThreadRef || !activeCwd || absolutePath === null) return null;
    const resource = workspaceAssetResource({
      kind: "workspace-file",
      threadRef: panelThreadRef,
      draft: routeThreadRef === null,
      workspaceRoot: activeCwd,
      absolutePath,
    });
    return resource._tag === "workspace-file" ||
      resource._tag === "media-file" ||
      resource._tag === "draft-workspace-file" ? (
      <div className="flex justify-center p-3">
        <ChatMarkdownAssetImage
          environmentId={panelThreadRef.environmentId}
          resource={resource}
          alt={filePath}
          workspaceRoot={activeCwd}
          // A binary change keeps the same diff metadata, and a draft has no mutation id: follow
          // each diff fetch so Refresh diff also re-reads the image.
          workspaceMutationId={`${workspaceMutationId ?? ""}:${branchDiffPreview.dataUpdatedAt}`}
        />
      </div>
    ) : null;
  };
  const openDiffFile = (filePath: string) => {
    const repositoryFile = repositoryFileTarget(filePath);
    openDiffFilePrimaryAction({
      // The file viewer reads below the thread's folder; a repository outside it opens in the editor.
      threadRef: repositoryFile?.insideThreadFolder === false ? null : panelThreadRef,
      filePath: repositoryFile?.insideThreadFolder === false ? repositoryFile.path : filePath,
      activeCwd: repositoryFile?.insideThreadFolder === false ? repositoryFile.cwd : activeCwd,
      repositoryRoot: repositoryFile ? undefined : activeRepositoryRoot,
      openInEditor: (targetPath) => {
        void (async () => {
          const result = await openInFileManager(targetPath);
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            console.warn("Failed to open diff file in editor.", {
              operation: "open-diff-file",
              ...(routeThreadRef
                ? {
                    environmentId: routeThreadRef.environmentId,
                    threadId: routeThreadRef.threadId,
                  }
                : {}),
              ...safeErrorLogAttributes(squashAtomCommandFailure(result)),
            });
          }
        })();
      },
    });
  };
  const toggleDiffFileCollapsed = useStableCallback((fileKey: string) => {
    const file = renderableFileEntries.find((file) => file.fileKey === fileKey);
    if (lazySource && file) requestFile(resolveFileDiffPath(file.fileDiff));
    const pending = file?.fileDiff.cacheKey?.endsWith(":pending") === true;
    updateCollapsedDiffFiles((current) => {
      const next = new Set(current);
      if (pending || next.has(fileKey)) {
        next.delete(fileKey);
      } else {
        next.add(fileKey);
      }
      return next;
    });
  });
  const setDiffFileCollapsed = useStableCallback((fileKey: string, collapsed: boolean) => {
    updateCollapsedDiffFiles((current) => {
      if (current.has(fileKey) === collapsed) return current;
      const next = new Set(current);
      if (collapsed) next.add(fileKey);
      else next.delete(fileKey);
      return next;
    });
  });

  const selectGitScope = (scope: "branch" | "unstaged") => {
    if (!panelThreadRef) return;
    useDiffPanelStore.getState().selectGitScope(panelThreadRef, scope);
  };
  const selectBranchBaseRef = (baseRef: string | null) => {
    if (!panelThreadRef) return;
    useDiffPanelStore.getState().selectBranchBaseRef(panelThreadRef, baseRef);
  };
  const selectGitRepository = (value: string) => {
    const nextPath = value === THREAD_FOLDER ? null : value;
    if (nextPath === (gitRepository?.repositoryPath ?? null)) return;
    setGitRepositoryPath(nextPath);
    // A base ref of the repository being left means nothing in the next one.
    if (rememberedBaseRef === null) return;
    selectBranchBaseRef(null);
    if (selectedGitScope === "unstaged") selectGitScope("unstaged");
  };
  const selectScopeValue = (value: string) => {
    if (value === "unstaged" || value === "branch") selectGitScope(value);
  };

  const headerRow = (
    <>
      <div className="@container/diff-refs flex min-w-0 flex-1 items-center gap-3 [-webkit-app-region:no-drag]">
        {/* A folder with no Git repository to read has no scope to pick. */}
        {isGitRepo && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="xs" variant="secondary" />}
              className="max-w-full"
              aria-label={gt("Diff scope: {scope}", { scope: selectedGitScopeLabel })}
              data-workspace-focus-default
            >
              <span className="truncate">{selectedGitScopeLabel}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={selectedGitScope} onValueChange={selectScopeValue}>
                <DropdownMenuRadioItem value="branch" closeOnClick>
                  <span>
                    <T>Changes</T>
                  </span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="unstaged" closeOnClick>
                  <span>
                    <T>Uncommitted</T>
                  </span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {gitRepositories.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="xs" variant="ghost-muted" />}
              className="min-w-14 max-w-48 shrink"
              aria-label={gt("Repository: {name}", {
                name: gitRepository?.name ?? threadFolderName,
              })}
            >
              <span className="truncate">{gitRepository?.name ?? threadFolderName}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 max-w-72">
              <DropdownMenuRadioGroup
                value={gitRepository?.repositoryPath ?? THREAD_FOLDER}
                onValueChange={selectGitRepository}
              >
                {threadFolderIsRepo !== false ? (
                  <DropdownMenuRadioItem value={THREAD_FOLDER} closeOnClick>
                    <span className="min-w-0 truncate">{threadFolderName}</span>
                  </DropdownMenuRadioItem>
                ) : null}
                {gitRepositories.map((repository) => (
                  <DropdownMenuRadioItem
                    key={repository.repositoryPath}
                    value={repository.repositoryPath}
                    closeOnClick
                  >
                    <span className="min-w-0 truncate">{repository.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {showsComparisonTarget && (
          <div
            className="flex min-w-0 max-w-full items-center gap-2 overflow-hidden text-xs text-muted-foreground"
            aria-label={gt("Comparing {head} against {base}", {
              head: comparisonHeadRef,
              base: comparisonBaseRef,
            })}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  // Too narrow for both refs, keep the target readable and drop the head, which
                  // is the thread's own branch.
                  <span className="flex min-w-[min(3rem,calc(100%-2.75rem))] items-center gap-2 overflow-hidden @max-[20rem]/diff-refs:hidden" />
                }
              >
                <span className="min-w-0 max-w-48 truncate">{comparisonHeadRef}</span>
                <ArrowRightIcon className="size-3.5 shrink-0 opacity-70" />
              </TooltipTrigger>
              <TooltipPopup side="top">
                {`${comparisonHeadRef} → ${comparisonBaseRef}`}
              </TooltipPopup>
            </Tooltip>
            <SharedTooltipTrigger
              render={<span aria-hidden className="hidden @max-[20rem]/diff-refs:inline" />}
              label={`${comparisonHeadRef} → ${comparisonBaseRef}`}
            >
              <T>vs</T>
            </SharedTooltipTrigger>
            <span className="min-w-0 max-w-48 truncate">{comparisonBaseRef}</span>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        {codeViewFiles.length > 0 || (selectedGitSource?.files?.length ?? 0) > 0 ? (
          <DiffStatLabel
            additions={diffLineStat.additions}
            deletions={diffLineStat.deletions}
            className="mr-1 text-2xs"
            layout="inline"
          />
        ) : null}
        {canRefreshGitDiff && (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={isRefreshingDiff ? gt("Refreshing diff") : gt("Refresh diff")}
                onClick={refreshDiffFromUserAction}
              />
            }
            label={isRefreshingDiff ? gt("Refreshing diff…") : gt("Refresh diff")}
          >
            <RefreshIcon size="sm" refreshing={isRefreshingDiff} />
          </SharedTooltipTrigger>
        )}
      </div>
    </>
  );

  return (
    <DiffPanelShell mode={mode} header={headerRow}>
      {!activeThread ? (
        <div className="flex flex-1 items-center justify-center px-5 text-center text-xs text-muted-foreground/70">
          <T>Select a thread to inspect its changes.</T>
        </div>
      ) : isGitStatusPending ? (
        <DiffPanelLoadingState label={gt("Loading changes...")} />
      ) : isGitStatusFailed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-4 text-center text-xs">
          <p className="text-muted-foreground/70">
            <T>Changes are unavailable because this subject's Git status could not be read.</T>
          </p>
          <p className="max-w-full break-words text-error/80">{gitStatusQuery.error}</p>
          <Button type="button" size="xs" variant="secondary" onClick={gitStatusQuery.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : !isGitRepo ? (
        <div className="flex flex-1 items-center justify-center px-5 text-center text-xs text-muted-foreground/70">
          <T>Changes are unavailable because this subject is not a Git repository.</T>
        </div>
      ) : !canReadFiles ? (
        fileAccess.isPending ? (
          <DiffPanelLoadingState label={gt("Checking file access...")} />
        ) : (
          <div className="flex flex-1 items-center justify-center px-5 text-center text-xs text-muted-foreground/70">
            {fileAccess.error ?? gt("This connection cannot read local diffs.")}
          </div>
        )
      ) : (
        <>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
            {preview?.incomplete && (
              <p className="shrink-0 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-2xs text-muted-foreground">
                {selectedPatchError
                  ? gt(
                      "Showing tracked changes. Untracked changes could not be loaded. Refresh to retry.",
                    )
                  : gt("Showing tracked changes. Checking untracked files...")}
              </p>
            )}
            {isSelectedPatchTruncated && !lazySource && (
              <p className="shrink-0 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-2xs text-muted-foreground">
                {selectedGitSource?.files && !preview?.incomplete
                  ? gt(
                      "This preview exceeds the size limit. Changes shown are incomplete. Totals include all changes.",
                    )
                  : gt("This preview exceeds the size limit. Changes shown are incomplete.")}
              </p>
            )}
            {selectedPatchError && !renderablePatch && (
              <div className="px-3">
                <p className="mb-2 text-2xs text-error/80">{selectedPatchError}</p>
              </div>
            )}
            {!renderablePatch && !lazySource ? (
              isLoadingSelectedPatch ? (
                <DiffPanelLoadingState
                  label={
                    selectedGitScope === "unstaged"
                      ? gt("Loading uncommitted changes...")
                      : gt("Loading changes...")
                  }
                />
              ) : (
                <div className="flex h-full items-center justify-center px-3 py-2 text-xs text-muted-foreground/70">
                  <p>
                    {hasNoNetChanges
                      ? gt("No net changes in this selection.")
                      : gt("No patch available for this selection.")}
                  </p>
                </div>
              )
            ) : lazySource || renderablePatch?.kind === "files" ? (
              <div
                className="min-h-0 flex-1 overflow-hidden"
                onClickCapture={(event) => {
                  const action = getDiffHeaderClickAction(event.nativeEvent);
                  if (action?.type === "open") openDiffFile(action.filePath);
                  else if (action?.type === "toggle") toggleDiffFileCollapsed(action.fileKey);
                }}
                onContextMenuCapture={(event) => {
                  const composedPath = event.nativeEvent.composedPath?.() ?? [];
                  const title = composedPath.find(
                    (node): node is HTMLElement =>
                      node instanceof HTMLElement && node.hasAttribute("data-title"),
                  );
                  const filePath = title?.textContent?.trim();
                  if (!filePath) return;
                  event.preventDefault();
                  const repositoryFile = repositoryFileTarget(filePath);
                  onFileContextMenu(
                    repositoryFile?.cwd === undefined
                      ? {
                          environmentId: activeThread?.environmentId ?? null,
                          filePath,
                          workspaceRoot: activeCwd,
                          repositoryRoot: repositoryFile ? undefined : activeRepositoryRoot,
                        }
                      : {
                          environmentId: activeThread?.environmentId ?? null,
                          filePath: repositoryFile.path,
                          workspaceRoot: repositoryFile.cwd,
                        },
                    event,
                  );
                }}
              >
                <AnnotatableCodeView
                  key={collapseScopeKey ?? reviewSectionId}
                  environmentId={activeThread?.environmentId}
                  projectId={activeThread?.projectId}
                  codeViewKey={codeViewMountKey}
                  className="h-full min-h-0 overflow-auto"
                  files={codeViewFiles}
                  pendingFiles={pendingFiles}
                  renderCodeViewFooter={renderLoadingBoundary}
                  sectionId={reviewSectionId}
                  sectionTitle={reviewSectionTitle}
                  composerDraftTarget={composerDraftTarget}
                  renderHeaderFilenameSuffix={(fileDiff) => {
                    const path = resolveFileDiffPath(fileDiff);
                    const state = fileStates.get(path);
                    return (
                      <DiffFileHeaderSuffix
                        filePath={path}
                        workspaceRoot={activeCwd}
                        hasStat={fileStats.has(path)}
                        error={state?.error ?? false}
                        truncated={state?.truncated ?? false}
                        onRetry={retry}
                      />
                    );
                  }}
                  {...(lazySource
                    ? {
                        unsafeCSSExtra:
                          "[data-additions-count], [data-deletions-count] { display: none; }",
                        renderHeaderMetadata: (fileDiff: FileDiffMetadata) => {
                          const stat = fileStats.get(resolveFileDiffPath(fileDiff));
                          return stat ? (
                            <DiffStatLabel additions={stat.additions} deletions={stat.deletions} />
                          ) : null;
                        },
                      }
                    : {})}
                  onFileCollapsedChange={setDiffFileCollapsed}
                  imagePreviewPath={imagePreviewPath}
                  renderImagePreview={renderImagePreview}
                  renderHeaderPrefix={(fileDiff, fileKey, collapsed) => {
                    return (
                      <DiffFileCollapseToggle
                        filePath={resolveFileDiffPath(fileDiff)}
                        fileKey={fileKey}
                        collapsed={collapsed}
                        onToggle={toggleDiffFileCollapsed}
                        {...(fileDiff.cacheKey?.endsWith(":pending") &&
                        !collapsedDiffFileKeys.has(fileKey)
                          ? {
                              load: () => requestFile(resolveFileDiffPath(fileDiff)),
                            }
                          : {})}
                      />
                    );
                  }}
                  options={{
                    diffStyle: diffLayout === "split" ? "split" : "unified",
                    lineDiffType: "none",
                    overflow: wordWrap ? "wrap" : "scroll",
                    theme: diffThemeName,
                    preferredHighlighter: PREFERRED_HIGHLIGHTER,
                    themeType: resolvedTheme as DiffThemeType,
                    stickyHeaders: true,
                    ...(currentLoadDiffFiles ? { loadDiffFiles } : {}),
                  }}
                />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto p-2">
                <div className="space-y-2">
                  <p className="text-2xs text-muted-foreground/75">
                    {renderablePatch?.kind === "raw" ? renderablePatch.reason : null}
                  </p>
                  <pre
                    className={cn(
                      "max-h-[72vh] rounded-md border border-border/70 bg-background/70 p-3 font-mono text-2xs leading-relaxed text-muted-foreground/90",
                      wordWrap
                        ? "overflow-auto whitespace-pre-wrap wrap-break-word"
                        : "overflow-auto",
                    )}
                  >
                    {renderablePatch?.kind === "raw" ? renderablePatch.text : null}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </DiffPanelShell>
  );
}
