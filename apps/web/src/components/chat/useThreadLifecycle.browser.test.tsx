import * as Cause from "effect/Cause";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  childThreadInputs: [] as EnvironmentThreadShell[],
  runCommand: (async () => undefined) as (input: unknown) => Promise<unknown>,
  threadActions: {} as Record<string, unknown>,
}));

vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: (() => true) as never,
  readEnvironmentScope: (() => true) as never,
}));

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => (input: unknown) => state.runCommand(input)) as never,
}));

vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() => (input: unknown) => state.runCommand(input)) as never,
}));

vi.mock(import("../../hooks/useThreadActions"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadActions: (() => state.threadActions) as never,
  useAcknowledgeThreadWoke: (() => () => undefined) as never,
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useChildThreadInputs: (() => state.childThreadInputs) as never,
}));

import { render } from "../../../test/render";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useThreadLifecycle } from "./useThreadLifecycle";

const environmentId = EnvironmentId.make("environment:test");

function setup() {
  state.childThreadInputs = [];
  state.runCommand = async () => undefined;
  state.threadActions = {};
}

function threadInput(threadId: string) {
  const ref = scopeThreadRef(environmentId, ThreadId.make(threadId));
  const thread = { id: ref.threadId, environmentId, branch: null, worktreePath: null };
  return {
    routeThreadKey: scopedThreadKey(ref),
    activeThread: thread as never,
    activeThreadId: ref.threadId,
    activeThreadRef: ref,
    threadDetailRef: ref,
    activeThreadKey: scopedThreadKey(ref),
  };
}

type ThreadInput = ReturnType<typeof threadInput>;
type Shortcuts = ReturnType<typeof useThreadLifecycle>["shortcuts"];

it.each([
  { remote: false, approval: false, link: "Open question" },
  { remote: true, approval: false, link: "Open question" },
  { remote: true, approval: false, link: "Child" },
  { remote: true, approval: true, link: "Open approval" },
])("opens the child in its environment ($remote, $link)", async ({ remote, approval, link }) => {
  setup();
  const parent = threadInput("parent");
  const childEnvironmentId = remote ? EnvironmentId.make("remote") : environmentId;
  state.childThreadInputs = [
    {
      id: ThreadId.make("child"),
      environmentId: childEnvironmentId,
      title: "Child",
      hasPendingApprovals: approval,
      lineage: { sideChat: false },
    } as EnvironmentThreadShell,
  ];
  await using screen = await render(
    <LifecycleHarness
      thread={parent}
      currentRouteThreadKeyRef={{ current: parent.routeThreadKey }}
    />,
    { router: "/environment:test/parent" },
  );
  await screen.getByRole("button", { name: link, exact: true }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe(
      `/${encodeURIComponent(childEnvironmentId)}/child`,
    ),
  );
});

function LifecycleHarness(props: {
  readonly thread: ThreadInput;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly shell?: EnvironmentThreadShell;
  readonly onShortcuts?: (shortcuts: Shortcuts) => void;
}) {
  const lifecycle = useThreadLifecycle({
    ...props.thread,
    environmentId,
    currentRouteThreadKeyRef: props.currentRouteThreadKeyRef,
    canOperateThread: true,
    clientSettingsHydrated: true,
    activeThreadShell: props.shell ?? null,
    limitRecoveryHoldsSnooze: false,
    activeLatestRun: null as never,
    serverConfig: props.shell ? ({} as never) : null,
    runtimeMode: "full-access" as never,
    isWorking: false,
    runIsLive: false,
    pendingBackgroundTasks: [{ taskId: "background-command", kind: "command" }] as never,
    turnItems: [],
    activePendingApproval: null as never,
    activePendingUserInput: null as never,
    nowMinute: "",
    composerRef: { current: null } as never,
    sendInFlightRef: { current: false },
    setOptimisticUserMessages: () => undefined,
    setThreadError: () => undefined,
    clearUsageLimitsFor: () => undefined,
    beginLocalDispatch: () => undefined,
    resetLocalDispatch: () => undefined,
    scrollToEnd: () => undefined,
    persistThreadSettingsForNextTurn: async () => ({ _tag: "Success", value: undefined }) as never,
  });
  props.onShortcuts?.(lifecycle.shortcuts);
  return (
    <>
      {lifecycle.childInputNow?.description}
      {lifecycle.childInputNow?.actions}
      {lifecycle.workNow?.actions}
    </>
  );
}

it.each(["Success", "Failure"] as const)(
  "keeps background stop requests per thread after %s",
  async (outcome) => {
    setup();
    const completions: Array<(result: unknown) => void> = [];
    state.runCommand = vi.fn(() => new Promise((resolve) => completions.push(resolve)));
    const threadA = threadInput("thread:a");
    const threadB = threadInput("thread:b");
    const currentRouteThreadKeyRef = { current: threadA.routeThreadKey };
    const harness = (thread: ThreadInput) => (
      <LifecycleHarness thread={thread} currentRouteThreadKeyRef={currentRouteThreadKeyRef} />
    );
    await using screen = await render(harness(threadA));
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect.element(page.getByRole("button", { name: "Stopping..." })).toBeDisabled();
    await screen.rerender(harness(threadB));
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await screen.rerender(harness(threadA));
    await expect.element(page.getByRole("button", { name: "Stopping..." })).toBeDisabled();
    completions[0]!(
      outcome === "Success"
        ? { _tag: "Success", value: undefined }
        : { _tag: "Failure", cause: Cause.fail(new Error("stop failed")) },
    );
    if (outcome === "Success") {
      await expect.element(page.getByRole("button", { name: "Stopping..." })).toBeDisabled();
    } else {
      await expect.element(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
    }
    await screen.rerender(harness(threadB));
    await expect.element(page.getByRole("button", { name: "Stopping..." })).toBeDisabled();
    expect(state.runCommand).toHaveBeenCalledTimes(2);
    completions[1]!({ _tag: "Success", value: undefined });
  },
);

it.each(["thread.settle", "thread.pin"] as const)(
  "does not toggle back when the %s shortcut is held down",
  async (command) => {
    setup();
    const unsettle = vi.fn(async () => ({ _tag: "Success", value: undefined }));
    state.runCommand = unsettle;
    const settleThread = vi.fn(async () => ({ _tag: "Success", value: undefined }));
    const pinThread = vi.fn(async () => ({ _tag: "Success", value: undefined }));
    const confirmAndUnpinThread = vi.fn(async () => ({ _tag: "Success", value: undefined }));
    state.threadActions = { settleThread, pinThread, confirmAndUnpinThread };
    const thread = threadInput("thread:a");
    let shortcuts: Shortcuts | undefined;
    const harness = (shell: Partial<EnvironmentThreadShell>) => (
      <LifecycleHarness
        thread={thread}
        currentRouteThreadKeyRef={{ current: thread.routeThreadKey }}
        shell={{ id: thread.activeThreadId, environmentId, ...shell } as EnvironmentThreadShell}
        onShortcuts={(latest) => (shortcuts = latest)}
      />
    );
    await using screen = await render(harness({}));
    const press = (repeat: boolean) =>
      shortcuts![command]({
        event: new KeyboardEvent("keydown", { key: "s", shiftKey: true, repeat }),
      });
    expect(press(false)).toBeUndefined();
    await screen.rerender(
      harness(
        command === "thread.settle"
          ? { settledOverride: "settled" }
          : { pinnedAt: "2026-01-01T00:00:00.000Z" },
      ),
    );
    // The key is still held, so the browser keeps sending repeats; they are consumed only.
    expect(press(true)).toBeUndefined();
    expect(command === "thread.settle" ? settleThread : pinThread).toHaveBeenCalledOnce();
    expect(unsettle).not.toHaveBeenCalled();
    expect(confirmAndUnpinThread).not.toHaveBeenCalled();
  },
);

it("leaves settle, pin, and regenerate-title shortcuts alone while a menu is open", async () => {
  setup();
  const settleThread = vi.fn(async () => ({ _tag: "Success", value: undefined }));
  const pinThread = vi.fn(async () => ({ _tag: "Success", value: undefined }));
  const atomCommand = vi.fn(async () => ({ _tag: "Success", value: undefined }));
  state.runCommand = atomCommand;
  state.threadActions = { settleThread, pinThread };
  const thread = threadInput("thread:a");
  let shortcuts: Shortcuts | undefined;
  await using screen = await render(
    <>
      <LifecycleHarness
        thread={thread}
        currentRouteThreadKeyRef={{ current: thread.routeThreadKey }}
        shell={{ id: thread.activeThreadId, environmentId } as EnvironmentThreadShell}
        onShortcuts={(latest) => (shortcuts = latest)}
      />
      <Menu>
        <MenuTrigger render={<button type="button" />}>Actions</MenuTrigger>
        <MenuPopup>
          <MenuItem>Item</MenuItem>
        </MenuPopup>
      </Menu>
    </>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await expect.element(page.getByRole("menu")).toBeVisible();

  for (const command of ["thread.settle", "thread.pin", "thread.regenerateTitle"] as const) {
    expect(shortcuts![command]({ event: new KeyboardEvent("keydown") })).toBe(false);
  }
  expect(settleThread).not.toHaveBeenCalled();
  expect(pinThread).not.toHaveBeenCalled();
  expect(atomCommand).not.toHaveBeenCalled();
});
