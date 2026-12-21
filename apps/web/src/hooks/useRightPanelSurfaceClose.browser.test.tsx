import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { useClosedViewStore } from "../closedViewStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { useRightPanelSurfaceClose } from "./useRightPanelSurfaceClose";

const fixture = vi.hoisted(() => ({
  allowed: new Set<string>(),
  previewSessions: {} as Record<string, unknown>,
  shells: new Map<string, unknown>(),
}));
vi.mock("../components/ChatView.logic", () => ({
  agentControlledBrowserCloseConfirmation: () => null,
}));
vi.mock("../previewStateStore", () => ({
  useThreadPreviewState: () => ({ sessions: fixture.previewSessions, desktopByTabId: {} }),
  setActivePreviewTab: () => {},
  beginPreviewSessionClose: () => {},
  cancelPreviewSessionClose: () => {},
}));
vi.mock("../browser/previewRuntime", () => ({ rendersServerTabNatively: () => false }));
vi.mock("../state/primaryEnvironment", async () => {
  const { Atom } = await import("effect/reactivity");
  return { primaryEnvironmentIdAtom: Atom.make(null) };
});
vi.mock("../state/session", () => ({
  useEnvironmentScope: (id: string) => fixture.allowed.has(id),
  readEnvironmentScope: (id: string) => fixture.allowed.has(id),
}));
vi.mock("../state/entities", () => ({
  useQuietThreadShell: () => null,
  useProject: () => null,
  readThreadShell: (ref: ScopedThreadRef) => fixture.shells.get(ref.threadId) ?? null,
  waitForThreadShellRemoval: async () => true,
}));
vi.mock("../composerDraftStore", async () => {
  const Schema = await import("effect/Schema");
  return {
    useComposerDraftStore: () => null,
    DraftId: Schema.String.pipe(Schema.brand("DraftId")),
  };
});
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success" }) as const,
}));
// The commands are replaced above; importing their runtime would connect a client.
vi.mock("../state/preview", () => ({ previewEnvironment: { close: {} } }));
vi.mock("../state/threads", () => ({ threadEnvironment: { delete: {} } }));
vi.mock("../state/shell", () => ({ environmentShell: { stateValueAtom: () => null } }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
}));

it("reopens the active browser first after closing every browser tab", async () => {
  fixture.allowed = new Set(["environment-a"]);
  const ref: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment-a"),
    threadId: ThreadId.make("thread-browsers"),
  };
  fixture.previewSessions = Object.fromEntries(
    ["tab-a", "tab-b"].map((tabId) => [tabId, { tabId, navStatus: { _tag: "Idle" } }]),
  );
  useRightPanelStore.setState({ byThreadKey: {} });
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.getState().openBrowser(ref, "tab-a");
  useRightPanelStore.getState().openBrowser(ref, "tab-b");
  useRightPanelStore.getState().activateSurface(ref, "browser:tab-a");
  function Harness() {
    const { closeAllSurfaces } = useRightPanelSurfaceClose({
      threadRef: ref,
    });
    return <button onClick={() => closeAllSurfaces()}>Close all</button>;
  }
  await using screen = await render(<Harness />);
  await screen.getByRole("button").click();
  await vi.waitFor(() => expect(useClosedViewStore.getState().entries).toHaveLength(2));
  expect(
    useClosedViewStore
      .getState()
      .entries.map((entry) => (entry.kind === "browser" ? entry.snapshot.tabId : null)),
  ).toEqual(["tab-a", "tab-b"]);
});

it("does not offer a side chat for reopen once closing it deleted it", async () => {
  fixture.allowed = new Set(["environment-a"]);
  const ref: ScopedThreadRef = {
    environmentId: EnvironmentId.make("environment-a"),
    threadId: ThreadId.make("thread-parent"),
  };
  const sideChatId = ThreadId.make("thread-side-chat");
  fixture.shells = new Map([
    [
      sideChatId,
      {
        id: sideChatId,
        lineage: { sideChat: true, parentThreadId: ref.threadId },
      },
    ],
  ]);
  useRightPanelStore.setState({ byThreadKey: {} });
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.getState().openThread(ref, sideChatId);
  const surface = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref)
    .surfaces[0]!;
  function Harness() {
    const { closeSurface } = useRightPanelSurfaceClose({
      threadRef: ref,
    });
    return <button onClick={() => closeSurface(surface)}>Close side chat</button>;
  }
  try {
    await using screen = await render(<Harness />);
    await screen.getByRole("button").click();
    await vi.waitFor(() => expect(useClosedViewStore.getState().entries).toEqual([]));
  } finally {
    fixture.shells = new Map();
  }
});
