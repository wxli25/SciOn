import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  CheckpointRef,
  CheckpointScopeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  type AssetResource,
  type ClientSettings,
  type OrchestrationGetTurnDiffResult,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  type ReviewDiffPreviewSource,
  type ScopedThreadRef,
  type VcsStatusResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { makeThreadFixture } from "~/test-fixtures";

type ResultAtom<A> = Atom.Atom<AsyncResult.AsyncResult<A, Error>>;

const state = vi.hoisted(() => ({
  thread: null as ReturnType<typeof makeThreadFixture> | null,
  threadRef: null as ScopedThreadRef | null,
  previews: new Map<string | null, ResultAtom<ReviewDiffPreviewResult>>(),
  patch: null as unknown as ResultAtom<ReviewDiffPreviewSource>,
  diffFilesCollapsed: false,
  project: { workspaceRoot: "/project", repositoryIdentity: null } as {
    workspaceRoot: string;
    repositoryIdentity: { rootPath: string } | null;
    trackedFolders?: ReadonlyArray<unknown>;
  },
  toolCallDetailReads: [] as unknown[],
  turnItemListReads: [] as unknown[],
  config: null as unknown as Atom.Atom<null>,
  status: null as unknown as ResultAtom<VcsStatusResult>,
  statusByCwd: new Map<string, ResultAtom<VcsStatusResult>>(),
  taskFolder: null as ResultAtom<unknown> | null,
  previewInputs: [] as ReviewDiffPreviewInput[],
  commitListReads: 0,
  refListReads: 0,
  checkpoints: [] as unknown[],
  checkpointDiff: null as Partial<OrchestrationGetTurnDiffResult> | null,
}));

vi.mock("~/state/server", () => ({
  serverEnvironment: { configValueAtom: () => state.config },
}));
vi.mock("~/state/review", () => ({
  reviewEnvironment: {
    diffPreview: ({ input }: { input: ReviewDiffPreviewInput }) => {
      state.previewInputs.push(input);
      return state.previews.get(input.baseRef ?? null)!;
    },
    // Only a call spy: nothing may ask for a commit list.
    branchCommits: () => {
      state.commitListReads += 1;
      return null;
    },
    diffFilePatch: () => state.patch,
    diffFileContents: {},
  },
}));
vi.mock("~/state/vcs", () => ({
  vcsEnvironment: {
    status: ({ input }: { input: { cwd: string } }) =>
      state.statusByCwd.get(input.cwd) ?? state.status,
    // Only a call spy: nothing may ask for the refs to compare against.
    listRefs: () => {
      state.refListReads += 1;
      return null;
    },
  },
}));
vi.mock("~/state/entities", () => ({
  useQuietThreadShell: () => state.thread,
  useProject: () => state.project,
  useThreadCheckpointSummaries: () => state.checkpoints,
  // Only a call spy: nothing may list the thread's turn items to find a tool call.
  useQuietThreadVisibleTurnItems: (ref: unknown) => {
    state.turnItemListReads.push(ref);
    return [];
  },
  useQuietThreadProjection: () => null,
}));
vi.mock("~/state/filesystem", () => ({
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
  filesystemEnvironment: { taskFolder: () => state.taskFolder },
}));
vi.mock("~/hooks/useThreadRouteTarget", () => ({ useThreadRouteRef: () => state.threadRef }));
vi.mock("~/hooks/useSettings", () => ({
  useClientSettings: (select: (settings: ClientSettings) => unknown) =>
    select({ ...DEFAULT_CLIENT_SETTINGS, diffFilesCollapsed: state.diffFilesCollapsed }),
  updateClientSettings: async () => {},
}));
vi.mock("~/hooks/useTheme", () => ({
  useRenderedAppearance: () => "dark",
  getRenderedAppearance: () => "dark",
  subscribeRenderedAppearance: () => () => {},
}));
vi.mock("~/state/queries", () => ({
  useCheckpointDiff: () => ({ data: state.checkpointDiff, error: null, isPending: false }),
  // Only a call spy: nothing may read a tool call's recorded patch.
  useTurnItemDetail: (target: unknown) => {
    state.toolCallDetailReads.push(target);
    return { data: null, error: null, isPending: false };
  },
  useDebouncedValue: <A,>(value: A) => value,
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => async () => {} }));
vi.mock("~/fileManager", () => ({ useOpenInFileManager: () => async () => {} }));
vi.mock("~/fileContextMenu", () => ({ useFileContextMenuHandler: () => () => {} }));
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => async () => {} }));
vi.mock("./files/DiffCommentAnnotation", () => ({ DiffCommentAnnotation: () => null }));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: (
    environmentId: EnvironmentId | null,
    resource: AssetResource | null,
    revision?: string | null,
  ) => {
    const valid =
      environmentId === EnvironmentId.make("environment") &&
      resource !== null &&
      (resource._tag === "draft-workspace-file"
        ? resource.cwd === cwd && resource.path.startsWith(`${cwd}/`)
        : (resource._tag === "workspace-file" || resource._tag === "media-file") &&
          state.thread !== null &&
          resource.threadId === state.thread.id &&
          resource.path.startsWith(`${cwd}/`));
    if (!valid) {
      return { _tag: "Failure" as const };
    }
    return {
      _tag: "Success" as const,
      url: `data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==#${revision ?? ""}`,
      expiresAt: Number.MAX_SAFE_INTEGER,
    };
  },
}));
vi.mock("./DiffFilePathCopyButton", () => ({ DiffFilePathCopyButton: () => null }));

import DiffPanel from "./DiffPanel";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import {
  type DiffPanelSelection,
  selectThreadBranchBaseRef,
  useDiffPanelSessionStore,
  useDiffPanelStore,
} from "~/diffPanelStore";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";

const cwd = "/project-worktree";
const errorMessage = "Could not find a common commit between 'origin/orphan' and HEAD.";

function preview(): ReviewDiffPreviewResult {
  return {
    cwd,
    generatedAt: DateTime.makeUnsafe("2026-10-30T00:00:00Z"),
    sources: [
      {
        id: "branch",
        kind: "branch-range",
        title: "Changes",
        baseRef: "main",
        headRef: "dev",
        diff: "",
        diffHash: "empty",
        truncated: false,
        patchesDeferred: true,
        files: [],
      },
    ],
  };
}

function setup(failedBaseRef: string | null) {
  const reset = () => {
    state.previewInputs.length = 0;
    state.commitListReads = 0;
    state.refListReads = 0;
    state.toolCallDetailReads.length = 0;
    state.turnItemListReads.length = 0;
    useDiffPanelStore.setState({
      byThreadKey: {},
      branchBaseRefByThreadKey: {},
    });
    useDiffPanelSessionStore.setState({ collapsedFileKeysByScopeKey: {} });
    useRightPanelStore.setState({ byThreadKey: {}, threadPanelVisibilityByThreadKey: {} });
    useComposerDraftStore.setState({
      draftsByThreadKey: {},
      draftThreadsByThreadKey: {},
      logicalProjectDraftThreadKeyByLogicalProjectKey: {},
    });
  };
  reset();
  state.diffFilesCollapsed = false;
  state.project = { workspaceRoot: "/project", repositoryIdentity: null };
  state.statusByCwd.clear();
  state.taskFolder = null;
  state.checkpoints = [];
  state.checkpointDiff = null;
  const patch = Atom.make<AsyncResult.AsyncResult<ReviewDiffPreviewSource, Error>>(
    AsyncResult.initial(),
  );
  state.patch = patch;
  state.threadRef = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
  };
  state.thread = makeThreadFixture({
    ...state.threadRef,
    id: state.threadRef.threadId,
    projectId: ProjectId.make("project"),
    branch: "dev",
    worktreePath: cwd,
  });
  state.previews.clear();
  state.previews.set(null, Atom.make(AsyncResult.success(preview())));
  state.previews.set("main", Atom.make(AsyncResult.success(preview())));
  state.previews.set(failedBaseRef, Atom.make(AsyncResult.fail(new Error(errorMessage))));
  state.config = Atom.make(null);
  state.status = Atom.make(
    AsyncResult.success({
      isRepo: true,
      hasPrimaryRemote: true,
      isDefaultRef: false,
      refName: "dev",
      hasWorkingTreeChanges: false,
      workingTree: { rootPath: cwd, files: [], insertions: 0, deletions: 0 },
      hasUpstream: true,
      aheadCount: 0,
      behindCount: 0,
      pr: null,
    }),
  );
  useDiffPanelStore.getState().selectBranchBaseRef(state.threadRef, failedBaseRef);
  const registry = AtomRegistry.make();
  return {
    registry,
    patch,
    threadRef: state.threadRef,
    [Symbol.dispose]() {
      registry.dispose();
      reset();
    },
  };
}

it.each([
  {
    name: "a saved unrelated branch",
    failedBaseRef: "origin/orphan",
    baseRef: "origin/orphan",
  },
  {
    name: "an automatic base with unrelated history",
    failedBaseRef: null,
    baseRef: null,
  },
])("recovers from $name without leaving the diff panel", async ({ failedBaseRef, baseRef }) => {
  using context = setup(failedBaseRef);
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText(errorMessage, { exact: true })).toBeVisible();
  // The comparison target is text: no selector offers another base to pick.
  expect(screen.getByRole("combobox").query()).toBeNull();
  // Uncommitted reads the working tree, which no branch needs a common commit with.
  const metadata = preview();
  state.previews.set(
    null,
    Atom.make(
      AsyncResult.success({
        ...metadata,
        sources: [
          { ...metadata.sources[0]!, kind: "working-tree" as const, baseRef: null, headRef: null },
        ],
      }),
    ),
  );
  await userEvent.click(screen.getByRole("button", { name: "Diff scope: Changes", exact: true }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Uncommitted", exact: true }));
  await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
  await expect.element(screen.getByText(errorMessage, { exact: true })).not.toBeInTheDocument();
  // Recovery is the working-tree read: it names no base that could fail.
  expect(state.previewInputs.at(-1)).toMatchObject({ cwd, sourceKind: "working-tree" });
  expect(state.previewInputs.at(-1)).not.toHaveProperty("baseRef");
  const key = scopedThreadKey(context.threadRef);
  expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({ kind: "unstaged" });
  expect(useDiffPanelStore.getState().branchBaseRefByThreadKey[key]).toBe(baseRef);
});

it("opens a repository-relative file from a nested project without a remote", async () => {
  using context = setup("origin/orphan");
  state.thread = { ...state.thread!, worktreePath: null };
  const path = "project/back\\slash.txt";
  const metadata = preview();
  const source = {
    ...metadata.sources[0]!,
    files: [{ path, previousPath: null, additions: 1, deletions: 0 }],
  };
  state.previews.set("main", Atom.make(AsyncResult.success({ ...metadata, sources: [source] })));
  state.status = Atom.make(
    AsyncResult.success({
      ...AsyncResult.getOrElse(context.registry.get(state.status), () => {
        throw new Error("Missing status");
      }),
      workingTree: { rootPath: "/", files: [], insertions: 0, deletions: 0 },
    }),
  );
  useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
    </RegistryContext.Provider>,
  );
  await userEvent.click(screen.getByText(path, { exact: true }));
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, context.threadRef),
  ).toMatchObject({ activeSurfaceId: "file:back\\slash.txt" });
});

// A repository the picker selects in a plain task folder has a status of its own.
it.each([
  { checkout: "the thread folder", repository: null },
  { checkout: "a selected repository", repository: `${cwd}/api` },
])("rereads the Uncommitted list after the Git menu commits $checkout", async ({ repository }) => {
  using context = setup(null);
  const path = "committed.txt";
  const metadata = preview();
  const source = {
    ...metadata.sources[0]!,
    kind: "working-tree" as const,
    files: [{ path, previousPath: null, additions: 1, deletions: 0 }],
  };
  let reads = 0;
  state.previews.set(
    null,
    Atom.readable(() => {
      reads += 1;
      return AsyncResult.success({ ...metadata, sources: [source] });
    }),
  );
  const dirty = (insertions: number) =>
    AsyncResult.success({
      isRepo: true,
      hasPrimaryRemote: true,
      isDefaultRef: false,
      refName: "dev",
      hasWorkingTreeChanges: insertions > 0,
      workingTree: { rootPath: cwd, files: [], insertions, deletions: 0 },
      hasUpstream: true,
      aheadCount: 0,
      behindCount: 0,
      pr: null,
    });
  const status = Atom.make(dirty(1));
  if (repository === null) {
    state.status = status;
  } else {
    state.status = Atom.make(
      AsyncResult.success({
        ...AsyncResult.getOrThrow(dirty(0)),
        isRepo: false,
        refName: null,
        workingTree: { files: [], insertions: 0, deletions: 0 },
      }),
    );
    state.statusByCwd.set(repository, status);
    state.project = { ...state.project, trackedFolders: [{}] };
    state.taskFolder = Atom.make(
      AsyncResult.success({
        taskFolder: {
          root: cwd,
          repositories: [{ repositoryPath: repository, name: "api", worktreePath: repository }],
        },
      }),
    );
  }
  useDiffPanelStore.getState().selectGitScope(context.threadRef, "unstaged");
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText(path, { exact: true })).toBeVisible();
  const readsBeforeCommit = reads;
  // The commit leaves nothing uncommitted, and status says so.
  context.registry.set(status, dirty(0));
  await vi.waitFor(() => expect(reads).toBeGreaterThan(readsBeforeCommit));
});

it("keeps test files visible despite the retired hide preference", async () => {
  using context = setup("origin/orphan");
  const storageKey = "t3code.diffHideTestFiles";
  const previousHideTestFiles = window.localStorage.getItem(storageKey);
  window.localStorage.setItem(storageKey, "true");
  using _restoreHideTestFiles = {
    [Symbol.dispose]() {
      if (previousHideTestFiles === null) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, previousHideTestFiles);
      }
    },
  };
  const path = "math.test.ts";
  const metadata = preview();
  const source = {
    ...metadata.sources[0]!,
    files: [{ path, previousPath: null, additions: 1, deletions: 0 }],
  };
  state.previews.set("main", Atom.make(AsyncResult.success({ ...metadata, sources: [source] })));
  useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText(path, { exact: true })).toBeVisible();
  expect(window.localStorage.getItem(storageKey)).toBe("true");
  expect(screen.getByRole("button", { name: "Hide test files", exact: true }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Show test files", exact: true }).query()).toBeNull();
  await expect.element(screen.getByText(/test files? hidden/)).not.toBeInTheDocument();
});

it.each([false, true])(
  "expands an unloaded file on the first click with default collapse %s",
  async (collapsed) => {
    using context = setup("origin/orphan");
    state.diffFilesCollapsed = collapsed;
    const path = `pending-${collapsed}.txt`;
    const metadata = preview();
    const source = {
      ...metadata.sources[0]!,
      files: [{ path, previousPath: null, additions: 1, deletions: 1 }],
    };
    state.previews.set("main", Atom.make(AsyncResult.success({ ...metadata, sources: [source] })));
    useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );
    const toggle = screen.getByRole("button", { name: `Expand ${path}`, exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    await act(() =>
      context.registry.set(
        context.patch,
        AsyncResult.success({
          ...source,
          diff: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-before\n+after\n`,
        }),
      ),
    );
    const loadedToggle = screen.getByRole("button", { name: `Collapse ${path}`, exact: true });
    await expect.element(loadedToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("after", { exact: true })).toBeVisible();
    await userEvent.click(loadedToggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  },
);

it.each([
  { label: "an existing thread", draft: false, path: "changed.png" },
  { label: "a new thread", draft: true, path: "draft-changed.png" },
])("previews a changed image on $label when its file row is expanded", async ({ draft, path }) => {
  using context = setup("origin/orphan");
  let composerDraftTarget: ScopedThreadRef | DraftId = context.threadRef;
  if (draft) {
    state.threadRef = null;
    state.thread = null;
    const draftId = DraftId.make("draft-image-preview");
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(
        scopeProjectRef(context.threadRef.environmentId, ProjectId.make("project")),
        draftId,
        { threadId: context.threadRef.threadId, worktreePath: cwd },
      );
    composerDraftTarget = draftId;
  }
  const metadata = preview();
  const source = {
    ...metadata.sources[0]!,
    files: [{ path, previousPath: null, additions: 0, deletions: 0 }],
  };
  const previewAtom = Atom.make(
    AsyncResult.success({ ...metadata, sources: [source] }, { timestamp: 1 }),
  );
  state.previews.set("main", previewAtom);
  useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={composerDraftTarget} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await userEvent.click(screen.getByRole("button", { name: `Expand ${path}`, exact: true }));
  await act(() =>
    context.registry.set(
      context.patch,
      AsyncResult.success({
        ...source,
        diff: `diff --git a/${path} b/${path}\nindex 19fc4a5..fd0af9e 100644\nBinary files a/${path} and b/${path} differ\n`,
      }),
    ),
  );
  await expect
    .element(screen.getByRole("button", { name: `Collapse ${path}`, exact: true }))
    .toHaveAttribute("aria-expanded", "true");
  const image = screen.getByRole("img", { name: path });
  await expect.element(image).toBeVisible();
  const firstSrc = image.element().getAttribute("src") ?? "";

  // Replacing a binary file keeps the diff metadata identical; a refetch must still re-read it.
  await act(() =>
    context.registry.set(
      previewAtom,
      AsyncResult.success({ ...metadata, sources: [source] }, { timestamp: 2 }),
    ),
  );
  await expect.element(image).not.toHaveAttribute("src", firstSrc);
});

it("says a turn diff cut off at the server's size limit is incomplete", async () => {
  using context = setup("origin/orphan");
  state.checkpoints = [
    {
      runId: "run",
      checkpointTurnCount: 1,
      checkpointRef: "ref",
      status: "ready",
      files: [],
      assistantMessageId: null,
      completedAt: "2026-01-01T00:00:00Z",
    },
  ];
  state.checkpointDiff = {
    diff: "diff --git a/first.txt b/first.txt\n--- a/first.txt\n+++ b/first.txt\n@@ -0,0 +1 @@\n+visible\n\n[truncated]",
  };
  // A turn picked before the panel's turn menu was retired.
  const key = scopedThreadKey(context.threadRef);
  useDiffPanelStore.setState({
    byThreadKey: {
      [key]: { kind: "turn", turnId: RunId.make("run"), filePath: null, revealRequestId: 1 },
    },
  });
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("first.txt", { exact: true }).first()).toBeVisible();
  await expect
    .element(screen.getByText("This preview exceeds the size limit. Changes shown are incomplete."))
    .toBeVisible();
});

it("shows a turn's repositories in a folder that is not a Git repository", async () => {
  using context = setup("origin/orphan");
  state.status = Atom.make(
    AsyncResult.success({
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
      hasUpstream: false,
      aheadCount: 0,
      behindCount: 0,
      pr: null,
    }),
  );
  const patch = (path: string) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-before\n+after\n`;
  const repository = (name: string) => ({
    scopeId: CheckpointScopeId.make(`scope-${name}`),
    name,
    repositoryPath: `${cwd}/${name}`,
    cwd: `${cwd}/${name}`,
    relativePath: name,
    files: [{ path: "README.md", kind: "modified", additions: 1, deletions: 1 }],
    baselineMissing: false,
  });
  state.checkpoints = [
    {
      runId: RunId.make("run-1"),
      checkpointTurnCount: 1,
      checkpointRef: CheckpointRef.make("refs/t3/root-1"),
      status: "missing",
      files: [],
      repositories: [repository("api"), repository("web")],
      assistantMessageId: null,
      completedAt: "2026-11-10T00:00:00.000Z",
    },
  ];
  state.checkpointDiff = {
    threadId: context.threadRef.threadId,
    fromTurnCount: 0,
    toTurnCount: 1,
    diff: "",
    repositories: ["api", "web"].map((name) => ({
      name,
      repositoryPath: `${cwd}/${name}`,
      relativePath: name,
      diff: patch("README.md"),
    })),
  };
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, width: 390, display: "flex", flexDirection: "column" }}>
        <DiffPanel
          mode="embedded"
          composerDraftTarget={context.threadRef}
          workspaceMutationId={null}
          visible
        />
      </div>
    </RegistryContext.Provider>,
  );
  const api = screen.getByRole("button", { name: "Collapse api/README.md", exact: true });
  const web = screen.getByRole("button", { name: "Collapse web/README.md", exact: true });
  await expect.element(api).toBeVisible();
  await expect.element(web).toBeVisible();
  // The turn's label stays readable in a phone-width panel, as text to read: no picker offers
  // another turn or a single repository, so both repositories show.
  await expect.element(screen.getByText("Latest turn", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: "Diff scope:" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Repository:" }).query()).toBeNull();
});

// A build before the panel's turn menu was retired saved the turn and the repository it showed.
it("shows the latest turn's repositories over a saved turn whose run is gone, and keeps the record", async () => {
  using context = setup("origin/orphan");
  // A plain folder holding repositories: its turns are the only diff the panel has.
  state.status = Atom.make(
    AsyncResult.success({
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
      hasUpstream: false,
      aheadCount: 0,
      behindCount: 0,
      pr: null,
    }),
  );
  const patch = (path: string) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-before\n+after\n`;
  const repository = (name: string) => ({
    scopeId: CheckpointScopeId.make(`scope-${name}`),
    name,
    repositoryPath: `${cwd}/${name}`,
    cwd: `${cwd}/${name}`,
    relativePath: name,
    files: [{ path: "README.md", kind: "modified", additions: 1, deletions: 1 }],
    baselineMissing: false,
  });
  const checkpoint = (runId: string, turnCount: number, names: string[]) => ({
    runId: RunId.make(runId),
    checkpointTurnCount: turnCount,
    checkpointRef: CheckpointRef.make(`refs/t3/root-${turnCount}`),
    status: "missing",
    files: [],
    repositories: names.map(repository),
    assistantMessageId: null,
    completedAt: `2026-11-${String(turnCount).padStart(2, "0")}T00:00:00.000Z`,
  });
  state.checkpoints = [
    checkpoint("run-older", 1, ["api"]),
    checkpoint("run-latest", 2, ["api", "web"]),
  ];
  state.checkpointDiff = {
    threadId: context.threadRef.threadId,
    fromTurnCount: 1,
    toTurnCount: 2,
    diff: "",
    repositories: ["api", "web"].map((name) => ({
      name,
      repositoryPath: `${cwd}/${name}`,
      relativePath: name,
      diff: patch("README.md"),
    })),
  };
  const key = scopedThreadKey(context.threadRef);
  // Saved as that build wrote it: narrowed to one repository, from a run the thread no longer has.
  const saved: DiffPanelSelection = {
    kind: "turn",
    turnId: RunId.make("run-gone"),
    filePath: null,
    revealRequestId: 3,
    repository: `${cwd}/web`,
  };
  useDiffPanelStore.setState({ byThreadKey: { [key]: saved } });
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  const api = screen.getByRole("button", { name: "Collapse api/README.md", exact: true });
  const web = screen.getByRole("button", { name: "Collapse web/README.md", exact: true });
  await expect.element(api).toBeVisible();
  await expect.element(web).toBeVisible();
  // The label names the turn actually shown, which is the latest one, not the one saved.
  await expect.element(screen.getByText("Latest turn", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: "Diff scope:" }).query()).toBeNull();
  // Showing that turn wrote nothing back: the gone run and the filter stay as saved.
  expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
});

// Paths as git's numstat reports them; the parsed patch keeps their edge whitespace.
it.each([
  { path: " leading.ts", name: " leading.ts" },
  { path: "src/trailing.ts ", name: "src/trailing.ts " },
])(
  "leaves the saved turn file $path collapsed, toggles it on click and keeps the record",
  async ({ path, name }) => {
    using context = setup("origin/orphan");
    state.diffFilesCollapsed = true;
    state.checkpoints = [
      {
        runId: "run",
        checkpointTurnCount: 1,
        checkpointRef: "ref",
        status: "ready",
        files: [],
        assistantMessageId: null,
        completedAt: "2026-01-01T00:00:00Z",
      },
    ];
    state.checkpointDiff = {
      diff: `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\t\n@@ -0,0 +1 @@\n+revealed\n`,
    };
    // A turn file picked before the panel's turn menu was retired.
    const key = scopedThreadKey(context.threadRef);
    const saved: DiffPanelSelection = {
      kind: "turn",
      turnId: RunId.make("run"),
      filePath: path,
      revealRequestId: 1,
    };
    useDiffPanelStore.setState({ byThreadKey: { [key]: saved } });
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );
    // Nothing reveals the saved file: like every file it starts as the collapse preference says.
    const toggle = screen.getByRole("button", { name: `Expand ${name}`, exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("button", { name: `Collapse ${name}`, exact: true }).query(),
    ).toBeNull();
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);

    await userEvent.click(toggle);
    const expanded = screen.getByRole("button", { name: `Collapse ${name}`, exact: true });
    await expect.element(expanded).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("revealed", { exact: true })).toBeVisible();
    await userEvent.click(expanded);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");

    // Neither showing that turn nor folding its file wrote anything back to the saved record.
    const record = useDiffPanelStore.getState().byThreadKey[key];
    expect(record).toBe(saved);
    expect(record).toMatchObject({ filePath: path, revealRequestId: 1 });
  },
);

// A build before the panel's tool call view was retired saved tool call selections.
it.each([
  { label: "no base ref", baseRef: null },
  { label: "a base ref", baseRef: "main" },
])(
  "opens a saved tool call selection on Git changes with $label, without reading the tool call",
  async ({ baseRef }) => {
    using context = setup("origin/orphan");
    const key = scopedThreadKey(context.threadRef);
    const saved: DiffPanelSelection = {
      kind: "tool-call",
      threadId: ThreadId.make("child"),
      itemId: TurnItemId.make("edit"),
      revision: "1",
    };
    const branchBaseRefByThreadKey: Record<string, string | null> =
      baseRef === null ? {} : { [key]: baseRef };
    useDiffPanelStore.setState({ byThreadKey: { [key]: saved }, branchBaseRefByThreadKey });
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </RegistryContext.Provider>,
    );
    await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Diff scope: Changes", exact: true }))
      .toBeVisible();

    // Every diff read is the branch range against the automatic base. None asked for the tool
    // call's recorded patch, and nothing listed turn items to find it.
    expect(state.previewInputs.length).toBeGreaterThan(0);
    for (const input of state.previewInputs) {
      expect(input).toMatchObject({ cwd, sourceKind: "branch-range" });
      expect(input).not.toHaveProperty("baseRef");
    }
    expect(state.toolCallDetailReads).toEqual([]);
    expect(state.turnItemListReads).toEqual([]);

    // The saved record is left as it was, and the base ref stays remembered on its own.
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toBe(branchBaseRefByThreadKey);
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), context.threadRef)).toBe(
      baseRef,
    );
  },
);

// The comparison target is text to read, however its base was chosen.
it.each([
  { label: "a saved base ref", baseRef: "main", serverBase: "main" },
  { label: "the automatic base", baseRef: null, serverBase: "origin/main" },
])(
  "shows the comparison target for $label as read-only text, without listing refs",
  async ({ baseRef, serverBase }) => {
    using context = setup("origin/orphan");
    // The server names the base it resolved, so an automatic one is shown by that name.
    const metadata = preview();
    state.previews.set(
      baseRef,
      Atom.make(
        AsyncResult.success({
          ...metadata,
          sources: [{ ...metadata.sources[0]!, baseRef: serverBase }],
        }),
      ),
    );
    useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, baseRef);
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </RegistryContext.Provider>,
    );
    const target = screen.getByLabelText(`Comparing dev against ${serverBase}`, { exact: true });
    // A header this narrow drops the thread's own branch and keeps the base readable.
    await expect.element(target.getByText("dev", { exact: true })).toBeInTheDocument();
    await expect.element(target.getByText(serverBase, { exact: true })).toBeVisible();
    expect(screen.getByText("Automatic", { exact: true }).query()).toBeNull();
    // Nothing offers another base: the target is no selector's trigger.
    expect(screen.getByRole("combobox").query()).toBeNull();
    // Every read is that branch range, and none asked for the refs to pick from.
    expect(state.previewInputs.length).toBeGreaterThan(0);
    for (const input of state.previewInputs) {
      expect(input).toMatchObject({ cwd, sourceKind: "branch-range" });
      if (baseRef === null) {
        expect(input).not.toHaveProperty("baseRef");
      } else {
        expect(input.baseRef).toBe(baseRef);
      }
    }
    expect(state.refListReads).toBe(0);
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), context.threadRef)).toBe(
      baseRef,
    );
  },
);

// A build before the commit view was retired saved single-commit selections.
it.each([
  { saved: "a base ref", baseRef: "main", resolvedBase: "main" },
  { saved: "no base ref", baseRef: null, resolvedBase: "origin/dev" },
])(
  "opens a saved commit selection with $saved on its branch range, without a Commits menu",
  async ({ baseRef, resolvedBase }) => {
    using context = setup("origin/orphan");
    const key = scopedThreadKey(context.threadRef);
    const saved: DiffPanelSelection = { kind: "commit", sha: "1a2b3c4d5e6f7890", baseRef };
    const metadata = preview();
    useDiffPanelStore.setState({
      byThreadKey: { [key]: saved },
      branchBaseRefByThreadKey: { [key]: baseRef },
    });
    // With no saved base ref, the server picks the automatic one and reports it.
    state.previews.set(
      null,
      Atom.make(
        AsyncResult.success({
          ...metadata,
          sources: [{ ...metadata.sources[0]!, baseRef: "origin/dev" }],
        }),
      ),
    );
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </RegistryContext.Provider>,
    );
    await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();

    // Every diff read is the branch range the commit was opened from, never the commit itself.
    expect(state.previewInputs.length).toBeGreaterThan(0);
    for (const input of state.previewInputs) {
      expect(input).toMatchObject({ cwd, sourceKind: "branch-range" });
      if (baseRef === null) {
        expect(input).not.toHaveProperty("baseRef");
      } else {
        expect(input.baseRef).toBe(baseRef);
      }
      expect(input).not.toHaveProperty("commitSha");
    }
    // The target is read-only text naming the base the server resolved.
    const target = screen.getByLabelText(`Comparing dev against ${resolvedBase}`, { exact: true });
    await expect.element(target.getByText(resolvedBase, { exact: true })).toBeVisible();
    expect(screen.getByRole("combobox").query()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Diff scope: Changes", exact: true }));
    await expect
      .element(page.getByRole("menuitemradio", { name: "Changes", exact: true }))
      .toHaveAttribute("aria-checked", "true");
    await expect
      .element(page.getByRole("menuitemradio", { name: "Uncommitted", exact: true }))
      .toBeVisible();
    // No turn is on the menu, as the latest one or as a submenu of every turn.
    expect(
      page.getByRole("menuitemradio", { name: "Latest turn", exact: true }).query(),
    ).toBeNull();
    expect(page.getByRole("menuitem", { name: "Turn", exact: true }).query()).toBeNull();
    expect(page.getByRole("menuitem", { name: "Commits", exact: true }).query()).toBeNull();

    // Nothing asked for a commit list, and the saved record is left as it was.
    expect(state.commitListReads).toBe(0);
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), context.threadRef)).toBe(
      baseRef,
    );
  },
);
