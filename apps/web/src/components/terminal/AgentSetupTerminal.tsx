import { useAtomMount } from "@effect/atom-react";
import {
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  readTerminalOutputUpdate,
  type TerminalOutputCursor,
  type TerminalSessionState,
} from "@t3tools/client-runtime/state/terminal";
import { msg } from "gt-react";
import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type TerminalWriteInput,
  type ThreadId,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  resolveTerminalFontPreference,
  resolveTerminalFontSizePreference,
} from "../../appearanceFonts";
import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { useClientSettings } from "../../hooks/useSettings";
import { isTerminalClearShortcut, terminalDeleteShortcutData } from "../../keybindings";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { attachedTerminalSessionAtom } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { GhosttyTerminalSurface } from "../../terminal/ghostty/surface";
import { terminalFontOptions, terminalThemeFromApp } from "../../terminal/ghostty/theme";
import {
  synchronizeTerminalSession,
  terminalPromptNavigationData,
  writeSystemMessage,
  writeTerminalOutputUpdate,
} from "../../terminal/ghostty/outputSync";
import { isTerminalUrl } from "../../terminal-links";
import { terminalInputWriter } from "./terminalInputWriter";

type TerminalStatus = TerminalSessionState["status"];
type WriteKind = "binary" | "reply";

/** A generation of writable output: a fresh PTY has not seen this surface's grid yet. */
function writableSessionGeneration(
  session: TerminalSessionState,
  canOperate: boolean,
): number | null {
  return canOperate && session.version > 0 && session.status === "running"
    ? session.output.generation
    : null;
}

/**
 * The terminal the onboarding page runs an agent's install or sign-in command in. It attaches
 * to one session and sends input; conversations have no terminal.
 */
export function AgentSetupTerminal({
  environmentId,
  threadId,
  terminalId,
  cwd,
  providerInstanceId,
  advancedTypography,
  onSessionExited,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly terminalId: string;
  readonly cwd: string;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly advancedTypography: boolean;
  readonly onSessionExited: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<GhosttyTerminalSurface | null>(null);
  const hasTerminalWriteAccess = useEffectEvent(() =>
    readEnvironmentScope(environmentId, AuthTerminalOperateScope),
  );
  const [error, setError] = useState<string | null>(null);
  const handleSessionExited = useEffectEvent(() => {
    if (hasTerminalWriteAccess()) onSessionExited();
  });
  const fontFamily = useClientSettings((settings) =>
    resolveTerminalFontPreference({
      advanced: advancedTypography,
      code: settings.fontFamilyCode,
      terminal: settings.fontFamilyTerminal,
    }),
  );
  const fontSize = useClientSettings((settings) =>
    resolveTerminalFontSizePreference({
      advanced: advancedTypography,
      code: settings.fontSizeCode,
      terminal: settings.fontSizeTerminal,
    }),
  );
  const fontRef = useRef(terminalFontOptions(fontFamily, fontSize));
  const runTerminalWrite = useAtomCommand(terminalEnvironment.write, {
    reportFailure: false,
  });
  const runTerminalResize = useAtomCommand(terminalEnvironment.resize, {
    reportFailure: false,
  });
  // The setup keeps the commands it began with, so a changed registry identity cannot restart it.
  const retainedTerminalWrite = useRef(runTerminalWrite);
  const retainedTerminalResize = useRef(runTerminalResize);
  const openInSystemBrowser = useOpenInSystemBrowser(environmentId);
  const retainedOpenInSystemBrowser = useRef(openInSystemBrowser);
  const terminalSessionAtom = attachedTerminalSessionAtom(environmentId, {
    threadId,
    terminalId,
    cwd,
    ...(providerInstanceId ? { providerInstanceId } : {}),
  });
  // Attaching starts with the viewport, while the WASM surface is still loading.
  useAtomMount(terminalSessionAtom);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies font family and size changes to the live terminal surface
  useEffect(() => {
    const next = terminalFontOptions(fontFamily, fontSize);
    if (next.family === fontRef.current.family && next.size === fontRef.current.size) return;
    fontRef.current = next;
    void terminalRef.current?.setFont(next);
  }, [fontFamily, fontSize]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- creates the terminal in the mount node and subscribes it to the session
  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    let cancelled = false;
    let teardown: (() => void) | null = null;
    const cleanups: Array<() => void> = [];
    const outputCursor = { current: INITIAL_TERMINAL_OUTPUT_CURSOR as TerminalOutputCursor };
    const exitHandled = { current: false };
    const readTerminalSession = () => appAtomRegistry.get(terminalSessionAtom);

    const sendTerminalInput = (data: string, kind?: WriteKind) => {
      // The server rejects input until the shell runs, and each rejection would print an error.
      const session = readTerminalSession();
      const generation = writableSessionGeneration(session, hasTerminalWriteAccess());
      if (generation === null) return;
      let reported = false;
      const report = (message: string) => {
        const terminal = terminalRef.current;
        if (reported || !terminal) return;
        reported = true;
        writeSystemMessage(terminal, message);
      };
      void terminalInputWriter(JSON.stringify([environmentId, threadId, terminalId]))(
        data,
        async (chunk, framing) => {
          if (
            writableSessionGeneration(readTerminalSession(), hasTerminalWriteAccess()) !==
            generation
          )
            return "not-dispatched";
          const fields: Pick<TerminalWriteInput, "binary" | "reply"> =
            kind === undefined ? {} : { [kind]: true };
          const result = await retainedTerminalWrite.current({
            environmentId,
            input: { threadId, terminalId, data: chunk, ...framing, ...fields },
          });
          if (result._tag === "Success") return true;
          report(thrownErrorMessage(result.cause, m) ?? m(msg("Terminal write failed")));
          return false;
        },
        undefined,
        () => report(m(msg("Terminal paste interrupted. Paste again when the terminal is ready."))),
      );
    };

    const handleBeforeKey = (event: KeyboardEvent): boolean => {
      // Full-screen apps read their own modified arrows; shell motions would break them.
      const navigationData = terminalRef.current
        ? terminalPromptNavigationData(terminalRef.current, event)
        : null;
      const sendData = (data: string) => {
        event.preventDefault();
        event.stopPropagation();
        sendTerminalInput(data);
        return false;
      };
      if (navigationData !== null) return sendData(navigationData);
      const deleteData = terminalDeleteShortcutData(event);
      if (deleteData !== null) return sendData(deleteData);
      if (!isTerminalClearShortcut(event)) return true;
      return sendData("\u000c");
    };

    const synchronizeStatus = (
      terminal: GhosttyTerminalSurface,
      previous: TerminalStatus,
      session: TerminalSessionState,
    ) => {
      if (session.version === 0) return;
      const status = session.status;
      if (status === "running") exitHandled.current = false;
      else if (
        !exitHandled.current &&
        status !== previous &&
        (status === "closed" || status === "exited")
      ) {
        exitHandled.current = true;
        writeSystemMessage(
          terminal,
          status === "closed" ? m(msg("Terminal closed")) : m(msg("Process exited")),
        );
        window.setTimeout(() => {
          if (exitHandled.current) handleSessionExited();
        }, 0);
      }
    };

    const setup = async (): Promise<(() => void) | null> => {
      const terminal = await GhosttyTerminalSurface.create(mount, {
        theme: terminalThemeFromApp(mount),
        font: fontRef.current,
        onData: (data) => sendTerminalInput(data),
        onBinary: (data) => sendTerminalInput(data, "binary"),
        onReply: (data) => sendTerminalInput(data, "reply"),
        onResize: (cols, rows) => {
          if (writableSessionGeneration(readTerminalSession(), hasTerminalWriteAccess()) === null)
            return;
          void retainedTerminalResize.current({
            environmentId,
            input: { threadId, terminalId, cols, rows },
          });
        },
        onSelectionChange: () => {},
        beforeKey: handleBeforeKey,
        onLinkActivate: (url) => {
          if (isTerminalUrl(url)) void retainedOpenInSystemBrowser.current(url);
        },
      });
      if (cancelled) {
        terminal.dispose();
        return null;
      }
      terminalRef.current = terminal;
      terminal.input.setAttribute("data-workspace-focus-default", "");
      terminal.input.readOnly = !hasTerminalWriteAccess();
      // Read and subscribe in one synchronous step so no output lands between them.
      let previousSession = readTerminalSession();
      // The first fit can precede authorization or attach; replay the grid for each writable session.
      let resizeGeneration = writableSessionGeneration(previousSession, hasTerminalWriteAccess());
      terminal.setSharedGrid(previousSession.grid);
      const initial = readTerminalOutputUpdate(
        previousSession.output,
        INITIAL_TERMINAL_OUTPUT_CURSOR,
      );
      writeTerminalOutputUpdate(terminal, initial);
      outputCursor.current = initial.cursor;
      if (previousSession.error !== null) writeSystemMessage(terminal, previousSession.error);
      synchronizeStatus(terminal, "closed", previousSession);
      cleanups.push(
        appAtomRegistry.subscribe(terminalSessionAtom, (session) => {
          const nextResizeGeneration = writableSessionGeneration(session, hasTerminalWriteAccess());
          if (nextResizeGeneration !== resizeGeneration) {
            resizeGeneration = nextResizeGeneration;
            if (nextResizeGeneration !== null) terminal.resendSize();
          }
          const previous = previousSession;
          previousSession = session;
          terminal.setSharedGrid(session.grid);
          outputCursor.current = synchronizeTerminalSession(
            terminal,
            previous,
            session,
            outputCursor.current,
          );
          synchronizeStatus(terminal, previous.status, session);
        }),
      );
      if (hasTerminalWriteAccess()) terminal.focus();

      const themeObserver = new MutationObserver(() => {
        terminal.setTheme(terminalThemeFromApp(mount));
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
      cleanups.push(() => themeObserver.disconnect());

      const fitTimer = window.setTimeout(() => {
        const wasAtBottom = terminal.isAtBottom();
        terminal.fit();
        if (wasAtBottom) terminal.scrollToBottom();
      }, 30);
      cleanups.push(() => window.clearTimeout(fitTimer));

      const done = cleanups.splice(0);
      return () => {
        for (const cleanup of done.toReversed()) cleanup();
        if (terminalRef.current === terminal) terminalRef.current = null;
        terminal.dispose();
      };
    };

    void setup()
      .then((nextTeardown) => {
        if (cancelled) {
          nextTeardown?.();
          return;
        }
        teardown = nextTeardown;
      })
      .catch((error: unknown) => {
        for (const cleanup of cleanups.toReversed()) cleanup();
        if (cancelled) return;
        setError(
          m(
            msg("{message}. Close and reopen the terminal to retry.", {
              message: thrownErrorMessage(error, m) ?? m(msg("Unable to initialize libghostty-vt")),
            }),
          ),
        );
      });

    return () => {
      cancelled = true;
      teardown?.();
    };
  }, [environmentId, terminalId, terminalSessionAtom, threadId]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="relative h-full w-full overflow-hidden bg-(--terminal-background)"
    >
      {error ? <p className="p-2 text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
