import {
  EMPTY_TERMINAL_SESSION_STATE,
  type TerminalSessionState,
} from "@t3tools/client-runtime/state/terminal";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { AgentSetupTerminal } from "./AgentSetupTerminal";
import "../../index.css";

const state = vi.hoisted(() => ({
  session: null as Atom.Writable<TerminalSessionState> | null,
  allowed: true,
  send: vi.fn(async (_value: unknown) => ({ _tag: "Success" as const })),
}));
vi.mock(import("../../state/terminalSessions"), async (original) => ({
  ...(await original()),
  attachedTerminalSessionAtom: () => state.session!,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => state.allowed,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.send) as never,
}));

it("keeps the setup PTY usable, rechecks permission on input and handles exit once", async () => {
  const running: TerminalSessionState = {
    ...EMPTY_TERMINAL_SESSION_STATE,
    status: "running",
    version: 1,
  };
  const session = Atom.make<TerminalSessionState>(running);
  state.session = session;
  const exited = vi.fn();
  const environmentId = EnvironmentId.make("local");
  const threadId = ThreadId.make("onboarding-agent-setup");
  const terminalId = "onboarding-3d309ccc-048b-4b9d-81b2-446d217520a6";
  await using screen = await render(
    <div style={{ width: 640, height: 320 }}>
      <AgentSetupTerminal
        environmentId={environmentId}
        threadId={threadId}
        terminalId={terminalId}
        cwd="/tmp"
        advancedTypography={false}
        onSessionExited={exited}
      />
    </div>,
    { router: false },
  );
  const input = () =>
    screen.container.querySelector<HTMLTextAreaElement>("textarea[data-workspace-focus-default]");
  await vi.waitFor(() => expect(input()).not.toBeNull(), { timeout: 10000 });
  const enter = (data: string) =>
    input()!.dispatchEvent(new InputEvent("input", { data, bubbles: true }));
  enter("sample");
  await vi.waitFor(() =>
    expect(state.send).toHaveBeenCalledWith({
      environmentId,
      input: { threadId, terminalId, data: "sample" },
    }),
  );
  using _timers = fakeTimers();
  state.allowed = false;
  enter("ignored");
  await act(async () => appAtomRegistry.set(session, { ...running, status: "exited", version: 2 }));
  // Exit is delivered in a task. Keep permissions revoked until that task has run.
  await vi.advanceTimersByTimeAsync(0);
  expect(state.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ input: expect.objectContaining({ data: "ignored" }) }),
  );
  expect(exited).not.toHaveBeenCalled();
  state.allowed = true;
  await act(async () => appAtomRegistry.set(session, { ...running, version: 3 }));
  await act(async () => appAtomRegistry.set(session, { ...running, status: "exited", version: 4 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(exited).toHaveBeenCalledOnce();
  await act(async () => appAtomRegistry.set(session, { ...running, status: "closed", version: 5 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(exited).toHaveBeenCalledOnce();
});
