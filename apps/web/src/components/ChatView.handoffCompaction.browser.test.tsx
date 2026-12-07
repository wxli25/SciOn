import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  dispatchedCommands,
  emitThreadEvent,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const CLAUDE = ProviderInstanceId.make("claudeAgent");

/** A settled native thread with 250k tokens of recorded context. */
function coldThread(threadId: string, instanceId = CLAUDE, model = "claude-opus-4-6") {
  const driver = ProviderDriverKind.make(instanceId);
  const thread = threadWithHistory(threadId, 3, {
    instanceId,
    model,
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make(`provider-${threadId}`),
    driver,
    providerInstanceId: instanceId,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver, nativeId: `native-${threadId}`, strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it.each([
  {
    source: "claudeAgent",
    model: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    target: CODEX_PROVIDER,
    next: "GPT-5.4",
  },
  {
    source: "codex",
    model: "gpt-5.4",
    label: "GPT-5.4",
    target: CLAUDE_PROVIDER,
    next: "Claude Opus 4.6",
  },
])(
  "sends a follow-up from $source to $next in the same conversation",
  async ({ source, model, label, target, next }) => {
    const thread = coldThread(`handoff-${source}`, ProviderInstanceId.make(source), model);
    using _environment = installFakeEnvironment([thread], {
      acceptCommands: true,
      providers: [
        CLAUDE_PROVIDER,
        CODEX_PROVIDER,
        { ...CODEX_PROVIDER, driver: "cursor", instanceId: "cursor", displayName: "Legacy Cursor" },
      ],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
    const compactAndSend = page.getByRole("button", { name: "Compact and send" });
    if (source === "claudeAgent") await expect.element(compactAndSend).toBeVisible();

    await page.getByRole("button", { name: label, exact: true }).click();
    await expect
      .element(page.getByRole("button", { name: /Legacy Cursor/ }))
      .not.toBeInTheDocument();
    // The picker lists only the active provider's models until you search.
    await userEvent.type(page.getByPlaceholder("Search models..."), next);
    await page.getByRole("option", { name: next, exact: false }).click();
    await expect.element(page.getByRole("button", { name: next, exact: true })).toBeVisible();
    await expect.element(compactAndSend).not.toBeInTheDocument();
    // Picking a model leaves the composer's settings menu open.
    await userEvent.keyboard("{Escape}");

    const editor = page.getByTestId("composer-editor");
    await userEvent.click(editor);
    await userEvent.type(editor, "keep going");
    await userEvent.keyboard("{Enter}");

    const messages = () =>
      dispatchedCommands().flatMap((command) =>
        command.type === "message.dispatch"
          ? [
              {
                threadId: command.threadId,
                text: command.text,
                instanceId: command.modelSelection?.instanceId,
              },
            ]
          : [],
      );
    const sent = { threadId: thread.id, text: "keep going", instanceId: target.instanceId };
    await vi.waitFor(() => expect(messages()).toContainEqual(sent));
    expect(messages()).toEqual([sent]);
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);
    await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  },
);

it("drops the compact offer on a cold Claude thread while /clear is armed", async () => {
  // At phone width, dismissing the fresh-session notice collapses the composer and hides the chip.
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = coldThread("thread-claude-cleared");
  using _environment = installFakeEnvironment([thread], { providers: [CLAUDE_PROVIDER] });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const chip = page.getByRole("button", { name: "Compact 250k tokens of history before sending" });
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(chip).toBeVisible();
  await expect.element(compactAndSend).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "/clear");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Your next message starts a fresh session")).toBeVisible();
  await expect.element(chip).not.toBeInTheDocument();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Submit message" })).toBeVisible();

  await page.getByRole("button", { name: "Keep the current session" }).click();
  await expect.element(chip).toBeVisible();
  await expect.element(compactAndSend).toBeVisible();
});

it("/compact stays in the slash menu while a turn runs, since a typed command queues", async () => {
  const history = threadWithHistory("compact-mid-turn", 2, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  using _environment = installFakeEnvironment([history], { providers: [CLAUDE_PROVIDER] });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${history.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 1 for ${history.id}.`)).toBeVisible();
  const compact = page.getByRole("option", { name: /^\/compact/ });

  await userEvent.type(page.getByTestId("composer-editor"), "/compact");
  await expect.element(compact).toBeVisible();

  const running = { ...history.runs[1]!, status: "running" as const, completedAt: null };
  await act(() => emitThreadEvent(history.id, { type: "run.updated", payload: running }));
  await expect.element(page.getByRole("button", { name: "Steer message" })).toBeVisible();
  await expect.element(compact).toBeVisible();
});
