import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  type AssetResource,
  type ClientSettings,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  type ReviewDiffPreviewSource,
  type ScopedThreadRef,
  type VcsStatusResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { Profiler } from "react";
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
  checkpointSummaryReads: [] as unknown[],
  checkpointDiffReads: [] as unknown[],
  status: null as unknown as ResultAtom<VcsStatusResult>,
  statusByCwd: new Map<string, ResultAtom<VcsStatusResult>>(),
  taskFolder: null as ResultAtom<unknown> | null,
  folders: null as ResultAtom<unknown> | null,
  // The folder each Git status read named, and each folder listing asked for.
  statusReads: [] as string[],
  folderQueries: [] as string[],
  previewInputs: [] as ReviewDiffPreviewInput[],
  commitListReads: 0,
  refListReads: 0,
  // Each request for a file's URL, as showing an image would make.
  assetUrlRequests: [] as Array<{
    environmentId: EnvironmentId | null;
    resource: AssetResource | null;
  }>,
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
  },
}));
vi.mock("~/state/vcs", () => ({
  vcsEnvironment: {
    // Every status read names its folder, so one of a sub-repository's shows.
    status: ({ input }: { input: { cwd: string } }) => {
      state.statusReads.push(input.cwd);
      return state.statusByCwd.get(input.cwd) ?? state.status;
    },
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
  // Only a call spy: nothing may read the thread's turn summaries.
  useThreadCheckpointSummaries: (ref: unknown) => {
    state.checkpointSummaryReads.push(ref);
    return [];
  },
  // Only a call spy: nothing may list the thread's turn items to find a tool call.
  useQuietThreadVisibleTurnItems: (ref: unknown) => {
    state.turnItemListReads.push(ref);
    return [];
  },
}));
vi.mock("~/state/filesystem", () => ({
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
  // Only call spies: nothing may list a folder's repositories to find one to read.
  filesystemEnvironment: {
    taskFolder: () => {
      state.folderQueries.push("taskFolder");
      return state.taskFolder;
    },
    listFolders: () => {
      state.folderQueries.push("listFolders");
      return state.folders;
    },
  },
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
  // Only a call spy: nothing may read a checkpoint diff.
  useCheckpointDiff: (target: unknown) => {
    state.checkpointDiffReads.push(target);
    return { data: null, error: null, isPending: false };
  },
  // Only a call spy: nothing may read a tool call's recorded patch.
  useTurnItemDetail: (target: unknown) => {
    state.toolCallDetailReads.push(target);
    return { data: null, error: null, isPending: false };
  },
  useDebouncedValue: <A,>(value: A) => value,
}));
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => async () => {} }));
vi.mock("./files/DiffCommentAnnotation", () => ({ DiffCommentAnnotation: () => null }));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  // Only a call spy: nothing may ask for a file's URL, as showing an image would.
  useAssetUrlState: (environmentId: EnvironmentId | null, resource: AssetResource | null) => {
    state.assetUrlRequests.push({ environmentId, resource });
    return { _tag: "Failure" as const };
  },
}));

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
// The refresh button's name says whether a read is going. With no scope menu it is the toolbar's
// one control, and only a repository whose Git status answered offers it.
const REFRESH_DIFF_NAME = /^Refresh(ing)? diff$/;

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
    state.statusReads.length = 0;
    state.folderQueries.length = 0;
    state.commitListReads = 0;
    state.refListReads = 0;
    state.assetUrlRequests.length = 0;
    state.toolCallDetailReads.length = 0;
    state.turnItemListReads.length = 0;
    state.checkpointSummaryReads.length = 0;
    state.checkpointDiffReads.length = 0;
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
  state.folders = null;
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
  // No selector offers another base to pick, and no menu offers another scope: the toolbar's one
  // control is the refresh, which a failed read leaves in place to ask again.
  expect(screen.getByRole("combobox").query()).toBeNull();
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
  // Uncommitted reads the working tree, which no branch needs a common commit with. With no
  // menu, the scope changes as the store records it.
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
  await act(() => useDiffPanelStore.getState().selectGitScope(context.threadRef, "unstaged"));
  await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
  await expect.element(screen.getByText(errorMessage, { exact: true })).not.toBeInTheDocument();
  // Recovery is the working-tree read: it names no base that could fail.
  expect(state.previewInputs.at(-1)).toMatchObject({ cwd, sourceKind: "working-tree" });
  expect(state.previewInputs.at(-1)).not.toHaveProperty("baseRef");
  const key = scopedThreadKey(context.threadRef);
  expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({ kind: "unstaged" });
  expect(useDiffPanelStore.getState().branchBaseRefByThreadKey[key]).toBe(baseRef);
});

// The viewer counts lines in each file header on its own, inside its shadow root; the panel
// keeps those counts hidden however the patch arrived. Each kind named has to be in the header,
// so one that never rendered fails rather than passes as nothing left to hide.
function expectViewerLineCountsHidden(
  container: HTMLElement,
  ...kinds: ReadonlyArray<"additions" | "deletions">
) {
  const header = container
    .querySelector("diffs-container")!
    .shadowRoot!.querySelector("[data-diffs-header]")!;
  for (const kind of kinds) {
    const counts = header.querySelectorAll<HTMLElement>(`[data-${kind}-count]`);
    expect(counts.length).toBeGreaterThan(0);
    for (const count of counts) expect(getComputedStyle(count).display).toBe("none");
  }
}

it("does not open a repository-relative file from a nested project without a remote", async () => {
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
  const title = screen.getByText(path, { exact: true });
  await expect.element(title).toBeVisible();
  expect(screen.container.querySelector("[data-diff-copy-path]")).toBeNull();
  expect(screen.getByRole("button", { name: "Copy file path", exact: true }).query()).toBeNull();
  // Neither the toolbar nor a file header counts added and removed lines. Both were read: the
  // refresh button is the toolbar's one control, the expand toggle sits in the file's header.
  const ariaLabels = Array.from(
    document.querySelectorAll("[aria-label]"),
    (element) => element.getAttribute("aria-label") ?? "",
  );
  expect(ariaLabels.filter((label) => REFRESH_DIFF_NAME.test(label))).toHaveLength(1);
  expect(ariaLabels).toContain(`Expand ${path}`);
  expect(ariaLabels.filter((label) => /additions, .*deletions/i.test(label))).toEqual([]);
  expectViewerLineCountsHidden(screen.container, "additions", "deletions");
  await userEvent.click(title);
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, context.threadRef),
  ).toMatchObject({ isOpen: false });
  const contextMenuEvent = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 2,
  });
  title.element().dispatchEvent(contextMenuEvent);
  expect(contextMenuEvent.defaultPrevented).toBe(false);
});

// The Uncommitted list follows the thread folder's own Git status.
it("rereads the Uncommitted list after the Git menu commits the thread folder", async () => {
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
  state.status = status;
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
])("expands a changed image's row on $label without previewing it", async ({ draft, path }) => {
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
  // Counts the panel's renders, so the refetch below can be seen to have been taken in.
  let renders = 0;
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <Profiler id="diff-panel" onRender={() => (renders += 1)}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={composerDraftTarget} workspaceMutationId={null} visible />
        </div>
      </Profiler>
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
  // Git sends no patch for an image: the expanded row shows no image and reads none to show.
  expect(screen.container.querySelector("img")).toBeNull();
  expect(state.assetUrlRequests).toEqual([]);

  // Replacing a binary file keeps the diff metadata identical, so a refetch shows the same row.
  const rendersBeforeRefetch = renders;
  await act(() =>
    context.registry.set(
      previewAtom,
      AsyncResult.success({ ...metadata, sources: [source] }, { timestamp: 2 }),
    ),
  );
  // The panel rendered with the refreshed answer: the row is as it was, and nothing was read.
  expect(renders).toBeGreaterThan(rendersBeforeRefetch);
  await expect
    .element(screen.getByRole("button", { name: `Collapse ${path}`, exact: true }))
    .toHaveAttribute("aria-expanded", "true");
  expect(screen.container.querySelector("img")).toBeNull();
  expect(state.assetUrlRequests).toEqual([]);
});

it("says a Git diff cut off at the server's size limit is incomplete", async () => {
  using context = setup("origin/orphan");
  const metadata = preview();
  // The server cut the patch and says so; it lists no files to load one by one.
  const source: ReviewDiffPreviewSource = {
    id: "branch",
    kind: "branch-range",
    title: "Changes",
    baseRef: "main",
    headRef: "dev",
    diff: "diff --git a/first.txt b/first.txt\n--- a/first.txt\n+++ b/first.txt\n@@ -0,0 +1 @@\n+visible\n",
    diffHash: "cut",
    truncated: true,
  };
  state.previews.set(
    "origin/orphan",
    Atom.make(AsyncResult.success({ ...metadata, sources: [source] })),
  );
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
  expect(state.checkpointSummaryReads).toEqual([]);
  expect(state.checkpointDiffReads).toEqual([]);
});

// A patch the server sent whole lists no files to load one by one. Its file header still
// carries the viewer's own line counts, and the panel hides those as it does for a file list.
it("hides the viewer's line counts in a patch the server sent whole", async () => {
  using context = setup("origin/orphan");
  const metadata = preview();
  const source: ReviewDiffPreviewSource = {
    id: "branch",
    kind: "branch-range",
    title: "Changes",
    baseRef: "main",
    headRef: "dev",
    diff: "diff --git a/first.txt b/first.txt\n--- a/first.txt\n+++ b/first.txt\n@@ -1 +1 @@\n-before\n+after\n",
    diffHash: "whole",
    truncated: false,
  };
  state.previews.set(
    "origin/orphan",
    Atom.make(AsyncResult.success({ ...metadata, sources: [source] })),
  );
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("first.txt", { exact: true }).first()).toBeVisible();
  await expect.element(screen.getByText("after", { exact: true })).toBeVisible();
  expectViewerLineCountsHidden(screen.container, "additions", "deletions");
});

// Paths as git's numstat reports them; the parsed patch keeps their edge whitespace.
it.each([
  { path: " leading.ts", name: " leading.ts" },
  { path: "src/trailing.ts ", name: "src/trailing.ts " },
])(
  "shows Git changes over a saved turn file $path without revealing it, and keeps the record",
  async ({ path, name }) => {
    using context = setup("origin/orphan");
    state.diffFilesCollapsed = true;
    const metadata = preview();
    const source = {
      ...metadata.sources[0]!,
      diff: `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\t\n@@ -0,0 +1 @@\n+revealed\n`,
      patchesDeferred: false,
      files: [{ path, previousPath: null, additions: 1, deletions: 0 }],
    };
    state.previews.set(null, Atom.make(AsyncResult.success({ ...metadata, sources: [source] })));
    // A turn file picked before the panel's turn view was retired. The base ref set up with the
    // thread stays remembered apart from it, and no diff of it answers.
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

    // Every diff read is the thread folder's branch range against the automatic base: neither the
    // remembered base ref nor anything saved with the turn names a request.
    expect(state.previewInputs.length).toBeGreaterThan(0);
    for (const input of state.previewInputs) {
      expect(input).toMatchObject({ cwd, sourceKind: "branch-range" });
      expect(input).not.toHaveProperty("baseRef");
    }
    // No turn summary or checkpoint is read to find a diff.
    expect(state.checkpointSummaryReads).toEqual([]);
    expect(state.checkpointDiffReads).toEqual([]);

    // Neither showing the changes nor folding a file wrote anything back to the saved record or
    // to the base ref remembered apart from it.
    const record = useDiffPanelStore.getState().byThreadKey[key];
    expect(record).toBe(saved);
    expect(record).toMatchObject({ filePath: path, revealRequestId: 1 });
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toEqual({
      [key]: "origin/orphan",
    });
  },
);

// A build before the panel's turn view was retired saved the turn and the repository it showed.
it("shows the thread folder's Git changes over a saved turn's gone run and repository, and keeps the record", async () => {
  using context = setup("origin/orphan");
  // The saved repository is one of the thread's task folder, so a saved filter left in use would
  // change what shows.
  const repository = `${cwd}/web`;
  state.project = { ...state.project, trackedFolders: [{}] };
  state.taskFolder = Atom.make(
    AsyncResult.success({
      taskFolder: {
        root: cwd,
        repositories: [{ repositoryPath: repository, name: "web", worktreePath: repository }],
      },
    }),
  );
  const key = scopedThreadKey(context.threadRef);
  // Saved as that build wrote it: narrowed to one repository, from a run the thread no longer
  // has, over a base ref that stays remembered apart from it.
  const saved: DiffPanelSelection = {
    kind: "turn",
    turnId: RunId.make("run-gone"),
    filePath: null,
    revealRequestId: 3,
    repository,
  };
  useDiffPanelStore.setState({
    byThreadKey: { [key]: saved },
    branchBaseRefByThreadKey: { [key]: "main" },
  });
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
  // No control names or picks the scope, so no turn is named either: the refresh is the toolbar's
  // one control.
  await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  await expect.element(screen.getByText("Latest turn", { exact: true })).not.toBeInTheDocument();
  // The thread folder is the repository read, not the one saved with the turn: no repository is
  // there to pick. The role name is a pattern: as text it would have to be the whole name.
  expect(screen.getByRole("button", { name: /^Repository:/ }).query()).toBeNull();

  // Every diff read is the thread folder's branch range against the automatic base: the gone
  // run, the saved repository and the remembered base ref name none of them, and no folder is
  // listed to find the saved repository.
  expect(state.previewInputs.length).toBeGreaterThan(0);
  for (const input of state.previewInputs) {
    expect(input).toMatchObject({ cwd, sourceKind: "branch-range" });
    expect(input).not.toHaveProperty("baseRef");
  }
  expect(state.statusReads.length).toBeGreaterThan(0);
  for (const read of state.statusReads) expect(read).toBe(cwd);
  expect(state.folderQueries).toEqual([]);
  // No turn summary or checkpoint is read to find the gone run's diff.
  expect(state.checkpointSummaryReads).toEqual([]);
  expect(state.checkpointDiffReads).toEqual([]);

  // Showing the changes wrote nothing back: the record and the base ref stay as saved.
  expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
  expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toEqual({ [key]: "main" });
});

const unavailableMessage = "Changes are unavailable because this subject is not a Git repository.";

function notARepository(): ResultAtom<VcsStatusResult> {
  return Atom.make(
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
}

// A build before the panel's turn view was retired saved a plain folder's turns, which were the
// only diff it had.
it("says changes are unavailable in a folder that is not a Git repository, without reading a saved turn", async () => {
  using context = setup("origin/orphan");
  state.status = notARepository();
  const key = scopedThreadKey(context.threadRef);
  const saved: DiffPanelSelection = {
    kind: "turn",
    turnId: RunId.make("run"),
    filePath: "README.md",
    revealRequestId: 2,
    repository: `${cwd}/api`,
  };
  useDiffPanelStore.setState({ byThreadKey: { [key]: saved } });
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
  // No scope menu, refresh or repository is offered, and nothing asked for a diff.
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Repository:" }).query()).toBeNull();
  expect(state.previewInputs).toEqual([]);
  // The saved turn is no way around it: no turn summary or checkpoint is read.
  expect(state.checkpointSummaryReads).toEqual([]);
  expect(state.checkpointDiffReads).toEqual([]);
  expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
});

it("says changes are unavailable in a plain folder that is not a Git repository, without asking for a diff", async () => {
  using context = setup("origin/orphan");
  state.status = notARepository();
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
  // The notice stays readable in a phone-width panel.
  await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
  // No scope menu, refresh or repository is offered, and nothing asked for a diff.
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Repository:" }).query()).toBeNull();
  expect(state.previewInputs).toEqual([]);
  expect(state.checkpointSummaryReads).toEqual([]);
  expect(state.checkpointDiffReads).toEqual([]);
  // The Git scope saved for the thread is left as it was.
  const key = scopedThreadKey(context.threadRef);
  expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({
    kind: "branch",
    baseRef: "origin/orphan",
  });
});

// With the scope menu gone, the refresh is the toolbar's one control: a repository whose Git
// status answered offers it at the end of the row, where the area's focus falls by default, and
// pressing it reads the diff again.
it("keeps the refresh at the end of a phone-width toolbar as the focus default, and rereads the diff", async () => {
  using context = setup(null);
  const path = "refreshed.txt";
  const metadata = preview();
  const source = {
    ...metadata.sources[0]!,
    files: [{ path, previousPath: null, additions: 1, deletions: 0 }],
  };
  let refreshes = 0;
  state.previews.set(
    null,
    Atom.readable(
      () => AsyncResult.success({ ...metadata, sources: [source] }),
      () => {
        refreshes += 1;
      },
    ),
  );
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
  await expect.element(screen.getByText(path, { exact: true })).toBeVisible();
  const refresh = screen.getByRole("button", { name: REFRESH_DIFF_NAME });
  await expect.element(refresh).toBeVisible();
  await expect.element(refresh).toBeEnabled();
  await expect.element(refresh).toHaveAttribute("data-workspace-focus-default");
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  // The toolbar holds that one control, at the end of its row and in view.
  const row = screen.container.querySelector<HTMLElement>("[data-surface-subheader]")!;
  expect(row.querySelectorAll("button")).toHaveLength(1);
  await expect.element(refresh).toBeInViewport();
  const rowBox = row.getBoundingClientRect();
  const refreshBox = refresh.element().getBoundingClientRect();
  expect(rowBox.right - refreshBox.right).toBeLessThan(12);
  expect(refreshBox.left).toBeGreaterThan(rowBox.left + rowBox.width / 2);
  // Pressing it reads the diff again, and leaves the saved scope as it was.
  const key = scopedThreadKey(context.threadRef);
  const saved = useDiffPanelStore.getState().byThreadKey[key];
  const refreshesBefore = refreshes;
  await userEvent.click(refresh);
  await vi.waitFor(() => expect(refreshes).toBeGreaterThan(refreshesBefore));
  await expect.element(screen.getByText(path, { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
});

// A thread's folder where the project tracks repositories, so the panel could look for another one.
const foldersOfTrackingProjects = [
  { folder: "a worktree", threadFolder: cwd, worktree: true },
  { folder: "a project's own folder", threadFolder: "/project", worktree: false },
];

// The project tracks a repository inside the thread's folder, which a task folder and the
// project's folders each list.
function trackASubRepositoryIn(threadFolder: string) {
  const repository = `${threadFolder}/api`;
  state.project = { ...state.project, trackedFolders: [{}] };
  state.taskFolder = Atom.make(
    AsyncResult.success({
      taskFolder: {
        root: threadFolder,
        repositories: [{ repositoryPath: repository, name: "api", worktreePath: repository }],
      },
    }),
  );
  state.folders = Atom.make(
    AsyncResult.success({ folders: [{ path: repository, name: "api", state: "git" }] }),
  );
}

// A sub-repository is not picked on the panel's own. A plain folder stays plain: no repository
// is offered to pick, none has its status or diff read, and no folder is listed to find one.
it.each(foldersOfTrackingProjects)(
  "no longer reads a sub-repository of a plain folder on its own, in $folder",
  async ({ threadFolder, worktree }) => {
    using context = setup(null);
    if (!worktree) state.thread = { ...state.thread!, worktreePath: null };
    trackASubRepositoryIn(threadFolder);
    const delayed = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, Error>>(
      AsyncResult.initial(true),
    );
    state.status = delayed;
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );

    // No repository, scope or refresh is offered while the folder's Git status is still out.
    await expect
      .element(screen.getByRole("status", { name: "Loading changes...", exact: true }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: /^Repository:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    expect(state.previewInputs).toEqual([]);

    // The folder is plain: the notice shows, and no scope, refresh or repository is there to pick.
    await act(() => context.registry.set(delayed, context.registry.get(notARepository())));
    await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    expect(screen.getByRole("button", { name: /^Repository:/ }).query()).toBeNull();
    expect(state.previewInputs).toEqual([]);
    // The thread's folder is the only one whose status was read, and no folder was listed.
    expect(state.statusReads.length).toBeGreaterThan(0);
    for (const read of state.statusReads) expect(read).toBe(threadFolder);
    expect(state.folderQueries).toEqual([]);
  },
);

// A folder with Git of its own is the one checkout read, in either Git scope. The repositories
// its project tracks beside it are neither listed nor read, and none is offered to pick, also
// while the folder's status is still out.
it.each(
  foldersOfTrackingProjects.flatMap((folder) => [
    { ...folder, scope: "branch" as const, sourceKind: "branch-range" },
    { ...folder, scope: "unstaged" as const, sourceKind: "working-tree" },
  ]),
)(
  "reads only the thread's folder for $scope changes in $folder of a project that tracks repositories",
  async ({ threadFolder, worktree, scope, sourceKind }) => {
    using context = setup(null);
    if (!worktree) state.thread = { ...state.thread!, worktreePath: null };
    trackASubRepositoryIn(threadFolder);
    // The automatic base's read answers with the scope's own source.
    const metadata = preview();
    state.previews.set(
      null,
      Atom.make(
        AsyncResult.success({
          ...metadata,
          sources: [
            scope === "unstaged"
              ? {
                  ...metadata.sources[0]!,
                  kind: "working-tree" as const,
                  baseRef: null,
                  headRef: null,
                }
              : metadata.sources[0]!,
          ],
        }),
      ),
    );
    if (scope === "unstaged") {
      useDiffPanelStore.getState().selectGitScope(context.threadRef, scope);
    }
    const ready = context.registry.get(state.status);
    const delayed = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, Error>>(
      AsyncResult.initial(true),
    );
    state.status = delayed;
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );

    // No repository, scope or refresh is offered while the folder's Git status is still out.
    await expect
      .element(screen.getByRole("status", { name: "Loading changes...", exact: true }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: /^Repository:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    expect(state.previewInputs).toEqual([]);

    // The folder's own diff shows with its refresh, and no scope or repository is there to pick.
    await act(() => context.registry.set(delayed, ready));
    await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
    await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: /^Repository:/ }).query()).toBeNull();
    // Every diff and status read names the thread's folder, and no folder was listed.
    expect(state.previewInputs.length).toBeGreaterThan(0);
    for (const input of state.previewInputs) {
      expect(input).toMatchObject({ cwd: threadFolder, sourceKind });
    }
    expect(state.statusReads.length).toBeGreaterThan(0);
    for (const read of state.statusReads) expect(read).toBe(threadFolder);
    expect(state.folderQueries).toEqual([]);
  },
);

// The thread folder's Git status decides what the panel can show. Until it answers the panel knows
// of no repository: it reads no diff, offers neither scope nor refresh, and does not call the
// folder plain.
it.each([
  { folder: "a Git repository", repo: true, waiting: false },
  { folder: "a folder that is not one", repo: false, waiting: false },
  { folder: "a Git repository", repo: true, waiting: true },
  { folder: "a folder that is not one", repo: false, waiting: true },
])(
  "waits for the thread folder's Git status before reading a diff or calling the folder $folder, query waiting $waiting",
  async ({ repo, waiting }) => {
    using context = setup("origin/orphan");
    useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
    const ready = context.registry.get(repo ? state.status : notARepository());
    const delayed = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, Error>>(
      AsyncResult.initial(waiting),
    );
    state.status = delayed;
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );
    // The folder is still loading: no diff is read, no scope or refresh is offered, and no
    // verdict shows.
    expect(state.previewInputs).toEqual([]);
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    await expect.element(screen.getByText(unavailableMessage)).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("status", { name: "Loading changes...", exact: true }))
      .toBeVisible();

    // Only the answer decides: a repository gets its diff and refresh, a plain folder the notice.
    await act(() => context.registry.set(delayed, ready));
    if (repo) {
      const refresh = screen.getByRole("button", { name: REFRESH_DIFF_NAME });
      await expect.element(refresh).toBeVisible();
      // No scope is there to pick, so the refresh is what the area's focus falls on by default.
      await expect.element(refresh).toHaveAttribute("data-workspace-focus-default");
      await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
      expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
      await expect.element(screen.getByText(unavailableMessage)).not.toBeInTheDocument();
      expect(state.previewInputs.length).toBeGreaterThan(0);
      for (const input of state.previewInputs) {
        expect(input).toMatchObject({ cwd, sourceKind: "branch-range", baseRef: "main" });
      }
    } else {
      await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
      expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
      expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
      expect(state.previewInputs).toEqual([]);
    }
    // Waiting for the folder reads no turn summary or checkpoint either.
    expect(state.checkpointSummaryReads).toEqual([]);
    expect(state.checkpointDiffReads).toEqual([]);
  },
);

const statusReadFailedMessage =
  "Changes are unavailable because this subject's Git status could not be read.";
const statusFailure = "Git status is unavailable right now.";

// A status read that fails with no earlier answer is reported, not guessed around: the folder is
// called neither a repository nor plain, no diff is read and neither scope nor refresh is
// offered. Retry asks for the status again, and a later answer decides what shows.
it.each([
  { folder: "a Git repository", repo: true },
  { folder: "a folder that is not one", repo: false },
])(
  "reports a failed Git status read without reading a diff, then shows $folder once a later read answers",
  async ({ repo }) => {
    using context = setup("origin/orphan");
    useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
    const ready = context.registry.get(repo ? state.status : notARepository());
    const answer = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, Error>>(
      AsyncResult.initial(),
    );
    let statusReads = 0;
    const status = Atom.make((get) => {
      statusReads += 1;
      return get(answer);
    });
    const settledStatusReads = () => {
      context.registry.get(status);
      return statusReads;
    };
    state.status = status;
    await using screen = await render(
      <RegistryContext.Provider value={context.registry}>
        <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
          <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
        </div>
      </RegistryContext.Provider>,
    );

    // The failed read is all that shows: its error, and no scope, refresh, diff, plain notice or
    // loading state.
    await act(() => context.registry.set(answer, AsyncResult.fail(new Error(statusFailure))));
    await expect.element(screen.getByText(statusReadFailedMessage)).toBeVisible();
    await expect.element(screen.getByText(statusFailure)).toBeVisible();
    expect(state.previewInputs).toEqual([]);
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    await expect.element(screen.getByText(unavailableMessage)).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading changes...", exact: true }).query(),
    ).toBeNull();

    // Retry asks for the folder's status again.
    const readsBeforeRetry = settledStatusReads();
    await userEvent.click(screen.getByRole("button", { name: "Retry", exact: true }));
    expect(settledStatusReads()).toBeGreaterThan(readsBeforeRetry);

    // A later answer decides: a repository gets its diff and refresh, a plain folder the notice.
    await act(() => context.registry.set(answer, ready));
    if (repo) {
      await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
      await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
      expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
      await expect.element(screen.getByText(unavailableMessage)).not.toBeInTheDocument();
      expect(state.previewInputs.length).toBeGreaterThan(0);
      for (const input of state.previewInputs) {
        expect(input).toMatchObject({ cwd, sourceKind: "branch-range", baseRef: "main" });
      }
    } else {
      await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
      expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
      expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
      expect(state.previewInputs).toEqual([]);
    }
    await expect.element(screen.getByText(statusReadFailedMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry", exact: true }).query()).toBeNull();
    // A failed read of the folder reads no turn summary or checkpoint either.
    expect(state.checkpointSummaryReads).toEqual([]);
    expect(state.checkpointDiffReads).toEqual([]);
  },
);

// An answer already given outlasts a later read that fails: the panel keeps showing what it showed.
it.each([
  { shows: "a repository's changes", repo: true },
  { shows: "the notice that there is no repository", repo: false },
])("keeps showing $shows when a later Git status read fails", async ({ repo }) => {
  using context = setup("origin/orphan");
  const answered = context.registry.get(repo ? state.status : notARepository());
  useDiffPanelStore.getState().selectBranchBaseRef(context.threadRef, "main");
  if (answered._tag !== "Success") throw new Error("The folder's Git status did not answer.");
  const status = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, Error>>(answered);
  state.status = status;
  await using screen = await render(
    <RegistryContext.Provider value={context.registry}>
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <DiffPanel composerDraftTarget={context.threadRef} workspaceMutationId={null} visible />
      </div>
    </RegistryContext.Provider>,
  );

  await act(() =>
    context.registry.set(
      status,
      AsyncResult.fail(new Error(statusFailure), { previousSuccess: Option.some(answered) }),
    ),
  );
  // The earlier answer still stands, and the failed read is not reported as the folder's.
  if (repo) {
    await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
    await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
  } else {
    await expect.element(screen.getByText(unavailableMessage)).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_DIFF_NAME }).query()).toBeNull();
    expect(state.previewInputs).toEqual([]);
  }
  await expect.element(screen.getByText(statusReadFailedMessage)).not.toBeInTheDocument();
  await expect.element(screen.getByText(statusFailure)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry", exact: true }).query()).toBeNull();
});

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
    await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();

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

// Nothing names the comparison, however its base was chosen.
it.each([
  { label: "a saved base ref", baseRef: "main", serverBase: "main" },
  { label: "the automatic base", baseRef: null, serverBase: "origin/main" },
])(
  "hides the comparison target for $label without listing refs",
  async ({ baseRef, serverBase }) => {
    using context = setup("origin/orphan");
    // The server names the base it resolved, so an automatic one has a name that could show.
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
    await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
    // The diff's answer is what named the base, so wait for it to show. No comparison target
    // comes with it: no label, the thread's own branch, the base or "Automatic", and nothing
    // offers another base or scope to pick.
    await expect.element(screen.getByText("No net changes in this selection.")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(screen.getByLabelText(/^Comparing /).query()).toBeNull();
    expect(screen.getByText("dev", { exact: true }).query()).toBeNull();
    expect(screen.getByText(serverBase, { exact: true }).query()).toBeNull();
    expect(screen.getByText("Automatic", { exact: true }).query()).toBeNull();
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
    // No comparison target names the base the server resolved: no label, the thread's own
    // branch or the base, and nothing offers another base or scope to pick.
    await expect.element(screen.getByRole("button", { name: REFRESH_DIFF_NAME })).toBeVisible();
    expect(screen.getByLabelText(/^Comparing /).query()).toBeNull();
    expect(screen.getByText("dev", { exact: true }).query()).toBeNull();
    expect(screen.getByText(resolvedBase, { exact: true }).query()).toBeNull();
    expect(screen.getByRole("combobox").query()).toBeNull();

    // No scope menu is offered, so no menu is open and no item is there to pick from: no scope,
    // no turn as the latest one or as a submenu of every turn, and no Commits.
    expect(screen.getByRole("button", { name: /^Diff scope:/ }).query()).toBeNull();
    expect(page.getByRole("menu").query()).toBeNull();
    expect(page.getByRole("menuitemradio").query()).toBeNull();
    expect(page.getByRole("menuitem").query()).toBeNull();

    // Nothing asked for a commit list, and the saved record is left as it was.
    expect(state.commitListReads).toBe(0);
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), context.threadRef)).toBe(
      baseRef,
    );
  },
);
