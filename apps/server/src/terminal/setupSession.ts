import { TerminalSessionLookupError, type TerminalMetadataStreamEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** The thread the welcome page runs an agent's install or sign-in command in. */
const AGENT_SETUP_THREAD_ID = "onboarding-agent-setup";

// The setup page names each terminal `onboarding-` and a random UUID; no other id opens one.
const AGENT_SETUP_TERMINAL_ID =
  /^onboarding-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface TerminalSessionRef {
  readonly threadId: string;
  readonly terminalId?: string | undefined;
}

/** Conversations have no terminal, so the agent setup session is the only terminal session. */
function isAgentSetupSession(session: TerminalSessionRef): boolean {
  return (
    session.threadId === AGENT_SETUP_THREAD_ID &&
    session.terminalId !== undefined &&
    AGENT_SETUP_TERMINAL_ID.test(session.terminalId)
  );
}

const unknownSession = (session: TerminalSessionRef) =>
  new TerminalSessionLookupError({
    threadId: session.threadId,
    terminalId: session.terminalId ?? "",
  });

/** Admits one setup terminal, or fails as an unknown session before any manager work. */
export const requireAgentSetupSession = (
  session: TerminalSessionRef,
): Effect.Effect<void, TerminalSessionLookupError> =>
  isAgentSetupSession(session) ? Effect.void : Effect.fail(unknownSession(session));

/** A setup terminal keeps its cwd, size and provider; it has no worktree, environment or auto-close. */
export const requireAgentSetupLaunch = (
  launch: TerminalSessionRef & {
    readonly worktreePath?: string | null | undefined;
    readonly env?: Readonly<Record<string, string>> | undefined;
    readonly stopOnSettle?: boolean | undefined;
  },
): Effect.Effect<void, TerminalSessionLookupError> =>
  requireAgentSetupSession(launch).pipe(
    Effect.andThen(() =>
      launch.worktreePath === undefined &&
      launch.env === undefined &&
      launch.stopOnSettle === undefined
        ? Effect.void
        : Effect.fail(unknownSession(launch)),
    ),
  );

/** The metadata feed carries setup terminals only; conversation terminal state never reaches a client. */
export function filterAgentSetupTerminalMetadata(
  event: TerminalMetadataStreamEvent,
): TerminalMetadataStreamEvent | null {
  switch (event.type) {
    case "snapshot":
      return { ...event, terminals: event.terminals.filter(isAgentSetupSession) };
    case "upsert":
      return isAgentSetupSession(event.terminal) ? event : null;
    case "remove":
      return isAgentSetupSession(event) ? event : null;
  }
}
