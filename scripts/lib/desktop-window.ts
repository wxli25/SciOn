// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
// Starts a packaged SciOn window in a home of its own and attaches to it through Chromium's
// DevTools port, for the desktop checks that drive the app the way its user does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

export const STEP_TIMEOUT_MS = 60_000;

export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export interface Desk {
  /** Ends when the app does. */
  readonly process: NodeChildProcess.ChildProcess;
  /** The app's own process id, once known. */
  readonly pid: () => number | undefined;
  readonly browser: Browser;
  readonly context: BrowserContext;
}

export interface DeskHome {
  /** The folder the app's process starts in, holding its home and window profile. */
  readonly profile: string;
  /** SCION_HOME: the server's data and the window's settings. */
  readonly home: string;
  readonly settingsFile: string;
  /**
   * Starts the app. `env` adds to or replaces variables of the environment it starts with; a
   * variable set to undefined is left out.
   */
  readonly launch: (env?: Readonly<Record<string, string | undefined>>) => Promise<Desk>;
  /** Changes the window's settings file before the next launch. */
  readonly writeSettings: (settings: Readonly<Record<string, unknown>>) => void;
  /** Removes the home and everything the app wrote. */
  readonly remove: () => void;
  /**
   * Chooses item `item`, counted from 0, of the native context menu the app opens next. Native
   * menus are drawn by Windows, outside the page that DevTools reaches.
   */
  readonly pickMenuItem: (item: number) => Promise<void>;
}

const INHERITED = /^(T3CODE_|SCION_|CLAUDE|MCP_|CODEX_|ELECTRON_)/;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const bound = probe.address();
      probe.close(() =>
        bound !== null && typeof bound !== "string"
          ? resolve(bound.port)
          : reject(new Error("No free port.")),
      );
    });
  });

/**
 * A fresh home for `executable`. Everything the app writes stays in it; the user's own SciOn data
 * is not touched. The Windows user folder stays real, so agents stay signed in.
 */
export function deskHome(options: {
  readonly executable: string;
  /** On Windows the window runs on a desktop of its own unless this asks to watch it. */
  readonly show: boolean;
  readonly prefix: string;
}): DeskHome {
  const profile = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), options.prefix));
  const home = NodePath.join(profile, "home");
  const settingsFile = NodePath.join(home, "userdata/client-settings.json");
  NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  // A fresh home's first launch installs the app's command and adds a folder to the user's PATH.
  // This marker says that launch already happened, so a check never edits the user's environment.
  NodeFS.writeFileSync(NodePath.join(home, "userdata/cli-command-first-launch"), "");

  const desktop = options.show ? "Default" : `scion-check-${process.pid}`;
  const launch = async (extra: Readonly<Record<string, string | undefined>> = {}) => {
    const port = await freePort();
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries({
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.test(key))),
      SCION_HOME: home,
      // The window's own profile.
      APPDATA: NodePath.join(profile, "appdata"),
      LOCALAPPDATA: NodePath.join(profile, "localappdata"),
      XDG_CONFIG_HOME: NodePath.join(profile, ".config"),
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_DISABLE_AUTO_UPDATE: "true",
      ...extra,
    }))
      if (value !== undefined) env[key] = value;
    let pid: number | undefined;
    let app: NodeChildProcess.ChildProcess;
    // A window on the user's desktop takes their keyboard, and their next key or click would land
    // in the check.
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node tooling has no Effect runtime.
    if (process.platform === "win32" && !options.show) {
      app = NodeChildProcess.spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          NodePath.join(import.meta.dirname, "hidden-desktop.ps1"),
          "-Desktop",
          desktop,
          "-CommandLine",
          `"${options.executable}" --remote-debugging-port=${port}`,
          "-Cwd",
          profile,
        ],
        { cwd: profile, env, stdio: ["ignore", "pipe", "inherit"] },
      );
      app.stdout?.on("data", (chunk: Buffer) => {
        const started = /pid (\d+)/.exec(chunk.toString());
        if (started?.[1]) pid = Number(started[1]);
      });
    } else {
      app = NodeChildProcess.spawn(options.executable, [`--remote-debugging-port=${port}`], {
        cwd: profile,
        env,
        stdio: "ignore",
      });
      pid = app.pid;
    }
    for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
      if (app.exitCode !== null) throw new Error(`The app exited (code ${app.exitCode}) at once.`);
      const browser = await chromium
        .connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 2_000 })
        .catch(() => undefined);
      const context = browser?.contexts()[0];
      if (browser && context) return { process: app, pid: () => pid, browser, context };
      await browser?.close().catch(() => {});
      await NodeTimersPromises.setTimeout(500);
    }
    throw new Error(`DevTools did not open within ${STEP_TIMEOUT_MS}ms.`);
  };

  return {
    profile,
    home,
    settingsFile,
    launch,
    writeSettings: (settings) => {
      // The window writes this file on the first changed setting, so a fresh home may lack it.
      const current = NodeFS.existsSync(settingsFile)
        ? JSON.parse(NodeFS.readFileSync(settingsFile, "utf8"))
        : {};
      NodeFS.writeFileSync(settingsFile, JSON.stringify({ ...current, ...settings }));
    },
    remove: () => NodeFS.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }),
    pickMenuItem: (item) =>
      new Promise<void>((resolve, reject) => {
        // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node tooling has no Effect runtime.
        if (process.platform !== "win32")
          return reject(new Error("Native menus are only chosen on Windows."));
        NodeChildProcess.execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            NodePath.join(import.meta.dirname, "pick-menu-item.ps1"),
            "-Desktop",
            desktop,
            "-Item",
            String(item),
          ],
          (error, stdout, stderr) =>
            error || !stdout.includes("picked")
              ? reject(new Error(`No menu item was chosen: ${stderr || stdout || error}`))
              : resolve(),
        );
      }),
  };
}

/** Asks the app to quit as its user would, so it saves what it has; kills it only if it stays. */
export async function quit(desk: Desk) {
  const exited = new Promise((resolve) =>
    desk.process.exitCode === null ? desk.process.once("exit", resolve) : resolve(undefined),
  );
  const session = await desk.browser.newBrowserCDPSession().catch(() => undefined);
  // The answer never comes: the app closes the connection as it quits.
  void session?.send("Browser.close").catch(() => {});
  await Promise.race([exited, NodeTimersPromises.setTimeout(10_000, undefined, { ref: false })]);
  await desk.browser.close().catch(() => {});
  const pid = desk.pid();
  if (desk.process.exitCode !== null || pid === undefined) return;
  try {
    process.kill(pid);
  } catch {
    // It quit between the look and the kill.
  }
  await Promise.race([exited, NodeTimersPromises.setTimeout(5_000, undefined, { ref: false })]);
}

/** The page of the built-in browser showing `url`, once it has opened. */
export async function guestAt(desk: Desk, url: string): Promise<Page> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 250) {
    const found = desk.context.pages().find((page) => !page.isClosed() && page.url() === url);
    if (found) return found;
    await NodeTimersPromises.setTimeout(250);
  }
  throw new Error(`The built-in browser did not open ${url}.`);
}

/**
 * The main window, once its sidebar is up. A fresh home opens straight on it: nothing here gets
 * past a setup page, so one showing up fails the check.
 */
export async function mainWindow(desk: Desk): Promise<Page> {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    for (const page of desk.context.pages()) {
      if (page.isClosed() || !page.url().startsWith("t3code://app/")) continue;
      try {
        if (await page.getByRole("button", { name: /^(Add subject|添加课题)$/ }).count())
          return page;
      } catch {
        // The window closed between the listing and the look.
      }
    }
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error("The main window did not open.");
}
