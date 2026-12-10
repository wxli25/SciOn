import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  type PullRequestDetailView,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { isMacPlatform } from "~/lib/utils";
import { act, fakeTimers, render } from "../../../test/render";

const { command, newThread, permissions, prepareThread, reads, shown } = vi.hoisted(() => ({
  command: vi.fn(),
  newThread: vi.fn(),
  permissions: { checkout: true, operate: true },
  prepareThread: vi.fn(),
  reads: { diff: [] as unknown[] },
  shown: { detail: null as PullRequestDetailView | null },
}));

vi.mock(import("~/hooks/useHandleNewThread"), () => ({
  useNewThreadHandler: (() => newThread) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
  readEnvironmentScope: (_environmentId: unknown, scope: unknown) =>
    scope === AuthOrchestrationOperateScope ? permissions.operate : permissions.checkout,
}));
vi.mock(import("~/state/sourceControlActions"), async (original) => ({
  ...(await original()),
  usePreparePullRequestThreadAction: (() => ({
    isAllowed: permissions.checkout,
    run: prepareThread,
    error: null,
  })) as never,
}));
vi.mock(import("./usePullRequestDetail"), async (original) => ({
  ...(await original()),
  usePullRequestDetail: (() => ({
    canWriteSourceControl: permissions.checkout,
    detailQuery: { isPending: false, refresh: vi.fn() },
    activityQuery: { isPending: false, refresh: vi.fn(), error: null },
    activity: null,
    sharedSummary: shown.detail,
    coreDetail: shown.detail,
    detail: shown.detail,
  })) as never,
}));
vi.mock(import("~/state/usePullRequestStack"), async (original) => ({
  ...(await original()),
  usePullRequestStack: (() => ({
    data: null,
    isFresh: true,
    isPending: false,
    error: null,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("~/state/pullRequests"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    pullRequestEnvironment: {
      ...actual.pullRequestEnvironment,
      diff: ((target: unknown) => {
        reads.diff.push(target);
        return actual.pullRequestEnvironment.diff(target as never);
      }) as never,
    },
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => command) as never,
}));
import { useGuideRunStore } from "./guide/guideRunStore";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";

const detail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 1,
  title: "Test pull request",
  body: "Original description",
  url: "https://github.com/owner/repo/pull/1",
  author: { login: "author", name: null, avatarUrl: null },
  viewer: "author",
  state: "open",
  isDraft: false,
  mergeability: "conflicting",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: "feature",
  baseBranch: "main",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "success", description: null, url: null }],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [],
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
    comment: false,
    search: true,
    actions: [],
    mergeMethods: [],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: true, comment: false },
  },
  viewerPermissions: {
    actions: [],
    comment: false,
    resolve: false,
    verdicts: [],
    requestReviewers: false,
  },
};

const environmentId = EnvironmentId.make("environment");
const draftId = DraftId.make("conflicts-draft");
const panel = (attach = false, reference = detail, shortcutsEnabled = false, tabOnPage = false) => (
  <PullRequestDetailPanel
    environmentId={environmentId}
    reference={reference}
    context="page"
    tabOnPage={tabOnPage}
    shortcutsEnabled={shortcutsEnabled}
    getShortcutContext={() => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    })}
    {...(attach ? { composerDraftTarget: draftId } : {})}
  />
);

function setup() {
  permissions.checkout = true;
  permissions.operate = true;
  reads.diff = [];
  shown.detail = detail;
  command.mockReset();
  newThread.mockReset();
  prepareThread.mockReset();
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  useGuideRunStore.setState(useGuideRunStore.getInitialState());
}

it.each([AuthSourceControlWriteScope, AuthOrchestrationOperateScope])(
  "disables conflict checkout when the connection loses %s",
  async (scope) => {
    setup();
    await using screen = await render(panel());
    const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
    await expect.element(resolve).toBeEnabled();
    if (scope === AuthSourceControlWriteScope) permissions.checkout = false;
    else permissions.operate = false;
    await screen.rerender(panel());
    await expect.element(resolve).toBeDisabled();
  },
);

it("can still add conflict resolution to an existing composer without checkout scopes", async () => {
  setup();
  permissions.checkout = false;
  permissions.operate = false;
  await using screen = await render(panel(true));
  const resolve = screen.getByRole("button", { name: "Resolve conflicts" });
  await expect.element(resolve).toBeEnabled();
  await act(() => resolve.click());
  const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
  expect(draft?.prompt).toContain("conflicts");
  expect(draft?.prompt).toContain(detail.url);
});

it("reads the first diff page once the pointer rests on the Code tab", async () => {
  setup();
  await using screen = await render(panel());
  using _timers = fakeTimers({ now: 0 });
  const code = screen.getByRole("button", { name: "Code", exact: true });
  await expect.element(code).toBeVisible();

  // userEvent advances fake timers while it runs (vitest#11242), blurring the 150 ms boundary.
  await act(() => code.element().dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
  await act(() => vi.advanceTimersByTime(149));
  expect(reads.diff).toEqual([]);
  await act(() => vi.advanceTimersByTime(1));
  // The page the Code tab reads first, keyed as the tab keys it, so a click paints from it.
  expect(reads.diff).toContainEqual({
    environmentId,
    input: { projectId: detail.projectId, repository: detail.repository, number: detail.number },
  });
});

it("leaves the copy-number shortcut alone in background threads and keybinding capture fields", async () => {
  setup();
  const received: boolean[] = [];
  const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  const shortcut = `{${mod}>}{Shift>}K{/Shift}{/${mod}}`;
  const onKeyDown = (event: { key: string; defaultPrevented: boolean }) => {
    if (event.key.toLowerCase() === "k") received.push(event.defaultPrevented);
  };
  const view = (background: boolean) => (
    <>
      <BackgroundThreadContext value={background}>
        {panel(false, detail, true)}
      </BackgroundThreadContext>
      <input aria-label="Keybinding" data-keybinding-capture="" readOnly onKeyDown={onKeyDown} />
      <button type="button" onKeyDown={onKeyDown}>
        Outside
      </button>
    </>
  );

  await using screen = await render(view(false));
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const outside = screen.getByRole("button", { name: "Outside" });
  const capture = screen.getByRole("textbox", { name: "Keybinding" });

  await userEvent.click(outside);
  await userEvent.keyboard(shortcut);
  await vi.waitFor(() => expect(write).toHaveBeenCalledWith("#1"));
  expect(received).toEqual([]);

  write.mockClear();
  await userEvent.click(capture);
  await userEvent.keyboard(shortcut);
  expect(write).not.toHaveBeenCalled();
  expect(received).toEqual([false]);

  await screen.rerender(view(true));
  await userEvent.click(outside);
  await userEvent.keyboard(shortcut);
  expect(write).not.toHaveBeenCalled();
  expect(received).toEqual([false, false]);
});

it("keeps each pull request's selected detail tab when switching pull requests on the page", async () => {
  setup();
  const pr1: PullRequestDetailView = { ...detail, number: 101 };
  const pr2: PullRequestDetailView = { ...detail, number: 102 };
  const show = (pr: PullRequestDetailView) => {
    shown.detail = pr;
    return <div key={pr.number}>{panel(false, pr, false, true)}</div>;
  };

  await using screen = await render(show(pr1));
  const tabButton = (name: "Summary" | "Timeline" | "Code") =>
    screen.getByRole("button", { name, exact: true });
  await expect.element(tabButton("Summary")).toHaveAttribute("aria-pressed", "true");
  await tabButton("Code").click();
  await expect.element(tabButton("Code")).toHaveAttribute("aria-pressed", "true");

  await screen.rerender(show(pr2));
  await expect.element(tabButton("Summary")).toHaveAttribute("aria-pressed", "true");
  await tabButton("Timeline").click();
  await expect.element(tabButton("Timeline")).toHaveAttribute("aria-pressed", "true");

  await screen.rerender(show(pr1));
  await expect.element(tabButton("Code")).toHaveAttribute("aria-pressed", "true");

  await screen.rerender(show(pr2));
  await expect.element(tabButton("Timeline")).toHaveAttribute("aria-pressed", "true");
});
