// @effect-diagnostics nodeBuiltinImport:off - the Windows launch smoke tests use filesystem notifications to observe real PowerShell launches.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as ExternalLauncher from "./externalLauncher.ts";
import { WindowsVerbatimSpawn } from "./windowsVerbatimSpawn.ts";

// Windows drive letters break mocked POSIX PATH splitting; these tests also require /bin/sh stubs.
const windowsHost = HostProcess.Platform.defaultValue() === "win32";

interface MockSpawnResult {
  readonly spawnError?: PlatformError.PlatformError;
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stall?: boolean;
}

function makeMockDetachedHandle(input: MockSpawnResult & { readonly onUnref?: () => void } = {}) {
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: input.stall
      ? Effect.never
      : Effect.succeed(ChildProcessSpawner.ExitCode(input.exitCode ?? 0)),
    isRunning: Effect.succeed(true),
    kill: () => Effect.void,
    unref: Effect.sync(() => {
      input.onUnref?.();
      return Effect.void;
    }),
    stdin: Sink.drain,
    stdout:
      input.stdout === undefined
        ? Stream.empty
        : Stream.make(new TextEncoder().encode(input.stdout)),
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });
}

const layerTest = (input: {
  readonly platform: NodeJS.Platform;
  readonly env?: Record<string, string>;
  readonly path?: Path.Path;
  readonly resolveExecutable?: (command: string) => string | undefined;
  readonly onSpawn?: (command: ChildProcess.StandardCommand) => void;
  readonly onUnref?: () => void;
  readonly spawnResult?: (command: ChildProcess.StandardCommand) => MockSpawnResult | undefined;
  readonly existingPaths?: ReadonlyArray<string>;
}) => {
  const layerSpawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        assert.equal(ChildProcess.isStandardCommand(command), true);
        if (!ChildProcess.isStandardCommand(command)) {
          throw new Error("Expected a standard command");
        }
        input.onSpawn?.(command);
        const result = input.spawnResult?.(command);
        if (result?.spawnError) return yield* result.spawnError;
        return makeMockDetachedHandle({
          ...(input.onUnref === undefined ? {} : { onUnref: input.onUnref }),
          ...result,
        });
      }),
    ),
  );

  return Layer.mergeAll(
    ExternalLauncher.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          NodeServices.layer,
          layerSpawner,
          input.path ? Layer.succeed(Path.Path, input.path) : Layer.empty,
          // Reveal fixtures name paths that do not exist on the test host.
          Layer.effect(
            FileSystem.FileSystem,
            Effect.map(FileSystem.FileSystem, (fileSystem) => ({
              ...fileSystem,
              exists: (path: string) =>
                input.existingPaths?.includes(path)
                  ? Effect.succeed(true)
                  : fileSystem.exists(path),
            })),
          ).pipe(Layer.provide(NodeServices.layer)),
        ),
      ),
    ),
    Layer.succeed(HostProcess.Platform, input.platform),
    Layer.succeed(
      SpawnExecutableResolution,
      (command) => input.resolveExecutable?.(command) ?? command,
    ),
    ConfigProvider.layer(ConfigProvider.fromEnv({ env: input.env ?? {} })),
  );
};

it.effect.each([
  { lookup: "SYSTEMROOT", env: { SYSTEMROOT: "D:\\Windows", windir: "E:\\Windows" }, drive: "D" },
  { lookup: "PATH", env: {}, drive: "C" },
])("opens the WSL browser via $lookup with the requested URL", ({ lookup, env, drive }) =>
  Effect.gen(function* () {
    const defaultPowerShell = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
    const mountedPowerShell =
      "/custom-mount/d/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
    const executable = lookup === "PATH" ? "powershell.exe" : mountedPowerShell;
    const missing = PlatformError.systemError({
      _tag: "NotFound",
      module: "ChildProcess",
      method: "spawn",
    });
    const target = "http://localhost:3773";
    const spawned: ChildProcess.StandardCommand[] = [];
    yield* ExternalLauncher.ExternalLauncher.use((launcher) => launcher.launchBrowser(target)).pipe(
      Effect.provide(
        layerTest({
          platform: "linux",
          env: { ...env, WSL_DISTRO_NAME: "Ubuntu" },
          onSpawn: (command) => spawned.push(command),
          spawnResult: (command) => {
            if (command.command === defaultPowerShell) return { spawnError: missing };
            if (command.command !== "wslpath") return undefined;
            return lookup === "PATH"
              ? { spawnError: missing }
              : { stdout: `${mountedPowerShell}\n` };
          },
        }),
      ),
      Effect.provideService(HostProcess.Environment, {}),
    );
    assert.deepEqual(
      spawned.map((command) => command.command),
      [defaultPowerShell, "wslpath", executable],
    );
    assert.deepEqual(spawned[1]?.args, [
      "-u",
      `${drive}:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ]);
    const encoded = String(spawned[2]?.args.at(-1));
    assert.include(Buffer.from(encoded, "base64").toString("utf16le"), `Start '${target}'`);
  }),
);

// Node throws ENOTDIR synchronously when the command is missing and PATH ends in a file.
it.effect("reports a browser that cannot spawn because PATH ends in a file as a launch error", () =>
  Effect.gen(function* () {
    const error = yield* ExternalLauncher.ExternalLauncher.use((launcher) =>
      launcher.launchBrowser("http://localhost:3773"),
    ).pipe(
      Effect.provide(
        layerTest({
          platform: "linux",
          onSpawn: () => {
            throw Object.assign(new Error("spawn ENOTDIR"), { code: "ENOTDIR", syscall: "spawn" });
          },
        }),
      ),
      Effect.provideService(HostProcess.Environment, {}),
      Effect.flip,
    );
    assert.equal(error._tag, "ExternalLauncherBrowserSpawnError");
  }),
);

// macOS command lookup cannot search a Windows drive-letter PATH.
it.effect.skipIf(windowsHost)("reports a Finder reveal that open -R rejects", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
    const open = path.join(binDir, "open");
    yield* fileSystem.writeFileString(open, "#!/bin/sh\n");
    yield* fileSystem.chmod(open, 0o755);
    const target = path.join(binDir, "linked-file.txt");
    yield* fileSystem.writeFileString(target, "");

    const exit = yield* Effect.gen(function* () {
      const launcher = yield* ExternalLauncher.ExternalLauncher;
      return yield* launcher
        .launchEditor({ editor: "file-manager", cwd: target, reveal: true })
        .pipe(Effect.exit);
    }).pipe(
      Effect.provide(
        layerTest({
          platform: "darwin",
          env: { PATH: binDir },
          spawnResult: (command) => {
            assert.deepEqual(command.args, ["-R", target]);
            return { exitCode: 1 };
          },
        }),
      ),
    );

    assert.ok(Exit.isFailure(exit));
    const error = Cause.squash(exit.cause);
    assert.instanceOf(error, ExternalLauncher.ExternalLauncherEditorSpawnError);
    assert.include(String(error), target);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.skipIf(windowsHost)(
  "launched browsers and file managers do not inherit ELECTRON_RUN_AS_NODE",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
      const codePath = path.join(binDir, "xdg-open");
      yield* fileSystem.writeFileString(codePath, "#!/bin/sh\n");
      yield* fileSystem.chmod(codePath, 0o755);

      const spawned: ChildProcess.StandardCommand[] = [];
      yield* Effect.gen(function* () {
        const launcher = yield* ExternalLauncher.ExternalLauncher;
        yield* launcher.launchBrowser("https://example.com");
        yield* launcher.launchEditor({ editor: "file-manager", cwd: "/workspace" });
      }).pipe(
        Effect.provide(
          layerTest({
            platform: "linux",
            env: { PATH: binDir, DISPLAY: ":0" },
            onSpawn: (command) => spawned.push(command),
          }),
        ),
        Effect.provideService(HostProcess.Environment, {
          PATH: binDir,
          DISPLAY: ":0",
          ELECTRON_RUN_AS_NODE: "1",
        }),
      );

      assert.deepEqual(
        spawned.map((command) => ({
          command: command.command,
          env: command.options.env,
          extendEnv: command.options.extendEnv,
        })),
        ["xdg-open", "xdg-open"].map((command) => ({
          command,
          env: { PATH: binDir, DISPLAY: ":0" },
          extendEnv: false,
        })),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.skipIf(windowsHost)(
  "a Linux server without a display offers and opens the file manager on the desktop session's display",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
      for (const name of ["xdg-open", "xdg-mime"]) {
        const filePath = path.join(binDir, name);
        yield* fileSystem.writeFileString(filePath, "#!/bin/sh\n");
        yield* fileSystem.chmod(filePath, 0o755);
      }

      const fileManager = (sessionEnv: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const spawned: ChildProcess.StandardCommand[] = [];
          const result = yield* Effect.gen(function* () {
            const launcher = yield* ExternalLauncher.ExternalLauncher;
            const editors = yield* launcher.resolveAvailableEditors();
            const kind = yield* launcher.resolveFileManagerRevealKind();
            const opened = yield* launcher
              .launchEditor({ editor: "file-manager", cwd: "/workspace" })
              .pipe(Effect.exit);
            return { offered: editors.includes("file-manager"), kind, opened };
          }).pipe(
            Effect.provide(
              layerTest({
                platform: "linux",
                env: { PATH: binDir },
                onSpawn: (command) => spawned.push(command),
                spawnResult: (command) =>
                  command.command === "busctl"
                    ? { stdout: JSON.stringify({ type: "as", data: sessionEnv }) }
                    : command.command === "xdg-mime"
                      ? { stdout: "org.kde.dolphin.desktop\n" }
                      : undefined,
              }),
            ),
            Effect.provideService(HostProcess.Environment, { PATH: binDir }),
          );
          const open = spawned.find((command) => command.command === "xdg-open");
          return { ...result, open: open && { args: open.args, env: open.options.env } };
        });

      const session = yield* fileManager(["DISPLAY=:0", "HOME=/home/user"]);
      assert.equal(session.offered, true);
      assert.equal(session.kind, "files");
      assert.equal(Exit.isSuccess(session.opened), true);
      assert.deepEqual(session.open, {
        args: ["/workspace"],
        env: { PATH: binDir, DISPLAY: ":0" },
      });

      // No one is logged in to a desktop, so there is no screen to open it on.
      const headless = yield* fileManager(["HOME=/home/user"]);
      assert.equal(headless.offered, false);
      assert.equal(headless.kind, undefined);
      assert.equal(Exit.isFailure(headless.opened), true);
      assert.equal(headless.open, undefined);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("rejects a stale code editor request without launching a process", () =>
  Effect.gen(function* () {
    const spawned: ChildProcess.StandardCommand[] = [];
    const error = yield* Effect.gen(function* () {
      const launcher = yield* ExternalLauncher.ExternalLauncher;
      return yield* Effect.flip(launcher.launchEditor({ editor: "vscode", cwd: "/workspace" }));
    }).pipe(
      Effect.provide(
        layerTest({
          platform: "linux",
          env: { DISPLAY: ":0" },
          onSpawn: (command) => spawned.push(command),
        }),
      ),
    );
    assert.equal(error._tag, "ExternalLauncherUnsupportedEditorError");
    assert.deepEqual(spawned, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const wslpathSpawner = (out: string | undefined) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (!ChildProcess.isStandardCommand(command)) {
          throw new Error("Expected a standard command");
        }
        assert.equal(command.command, "wslpath");
        return makeMockDetachedHandle(
          out === undefined ? { exitCode: 1 } : { exitCode: 0, stdout: `${out}\n` },
        );
      }),
    ),
  );

it.effect.each([
  // wslpath is mount-aware: a drive remapped in /etc/wsl.conf keeps its real letter.
  { target: "/mnt/d/project", wslpath: "E:\\project", expected: "E:\\project" },
  // wslpath missing or failing falls back to the hand-built UNC path.
  {
    target: "/home/user/repo",
    wslpath: undefined,
    expected: "\\\\wsl.localhost\\Ubuntu-24.04\\home\\user\\repo",
  },
  { target: "/", wslpath: undefined, expected: "\\\\wsl.localhost\\Ubuntu-24.04" },
])("resolveWslFileManagerPath resolves $target to $expected", ({ target, wslpath, expected }) =>
  Effect.gen(function* () {
    const result = yield* ExternalLauncher.resolveWslFileManagerPath(target, "Ubuntu-24.04");
    assert.equal(result, expected);
  }).pipe(Effect.provide(wslpathSpawner(wslpath))),
);

it.live.skipIf(!windowsHost)("opens Windows folders through the default shell handler", () =>
  Effect.gen(function* () {
    let spawned: ChildProcess.StandardCommand | undefined;
    yield* Effect.gen(function* () {
      const launcher = yield* ExternalLauncher.ExternalLauncher;
      yield* launcher.launchEditor({
        editor: "file-manager",
        cwd: "C:/workspace [draft]/author's ‘left’ ‚low‛ $media/’; Write-Output injected; #",
      });
    }).pipe(
      Effect.provide(
        layerTest({
          platform: "win32",
          env: { PATH: "C:\\Windows", PATHEXT: ".EXE" },
          onSpawn: (command) => {
            spawned = command;
          },
        }),
      ),
    );
    assert.ok(spawned);
    assert.equal(spawned.options.detached, false);
    const source = Buffer.from(String(spawned.args.at(-1) ?? ""), "base64").toString("utf16le");
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const output = yield* spawner.string(
      ChildProcess.make(spawned.command, [
        ...spawned.args.slice(0, -1),
        Buffer.from(
          `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); function Invoke-Item { param($LiteralPath) Write-Output $LiteralPath }; ${source}`,
          "utf16le",
        ).toString("base64"),
      ]),
    );
    assert.equal(
      output.trim(),
      "C:\\workspace [draft]\\author's ‘left’ ‚low‛ $media\\’; Write-Output injected; #",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

for (const [replacement, verb, handler, target, expected] of [
  ["none", "none", "", "C:/repo/file.txt", 'explorer.exe /select,"C:\\repo\\file.txt"'],
  ["Directory", "openindopus", "dopusrt.exe", "C:/repo/file.txt", "shell:C:\\repo"],
  ["Folder", "openindopus", "dopusrt.exe", "C:/repo/file.txt", "shell:C:\\repo"],
  [
    "Folder",
    "open",
    '"C:\\Windows\\explorer.exe"',
    "C:/repo/file.txt",
    'explorer.exe /select,"C:\\repo\\file.txt"',
  ],
  [
    "Folder",
    "open",
    "ExplorerDelegate",
    "C:/repo/file.txt",
    'explorer.exe /select,"C:\\repo\\file.txt"',
  ],
  [
    "Drive",
    "openindopus",
    "dopusrt.exe",
    "C:/repo/file.txt",
    'explorer.exe /select,"C:\\repo\\file.txt"',
  ],
  ["Drive", "openindopus", "dopusrt.exe", "C:/file.txt", "shell:C:\\"],
] as const) {
  it.live.skipIf(!windowsHost)(
    `reveals ${target} with ${replacement}/${verb} handled by ${handler}`,
    () =>
      Effect.gen(function* () {
        let spawned: ChildProcess.StandardCommand | undefined;
        yield* Effect.gen(function* () {
          const launcher = yield* ExternalLauncher.ExternalLauncher;
          yield* launcher.launchEditor({
            editor: "file-manager",
            cwd: target,
            reveal: true,
          });
        }).pipe(
          Effect.provide(
            layerTest({
              platform: "win32",
              env: { PATH: "C:\\Windows", PATHEXT: ".EXE" },
              existingPaths: [target],
              onSpawn: (command) => {
                spawned = command;
              },
            }),
          ),
        );
        assert.ok(spawned);
        const source = Buffer.from(String(spawned.args.at(-1) ?? ""), "base64").toString("utf16le");
        const stubs = `function Get-ItemProperty { param($LiteralPath, $ErrorAction) @{ '(default)' = if ($LiteralPath -eq 'Registry::HKEY_CLASSES_ROOT\\${replacement}\\shell') { '${verb}' } elseif ($LiteralPath -eq 'Registry::HKEY_CLASSES_ROOT\\${replacement}\\shell\\${verb}\\command') { '${handler}' } else { 'none' }; DelegateExecute = if ('${handler}' -eq 'ExplorerDelegate') { '{11dbb47c-a525-400b-9e80-a54615a090c0}' } else { '' } } }; function Invoke-Item { param($LiteralPath) Write-Output "shell:$LiteralPath" }; function Start-Process { param($FilePath, $ArgumentList) Write-Output "$FilePath $ArgumentList" }; `;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const output = yield* spawner.string(
          ChildProcess.make(spawned.command, [
            ...spawned.args.slice(0, -1),
            Buffer.from(stubs + source, "utf16le").toString("base64"),
          ]),
        );
        assert.equal(output.trim(), expected);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

it.effect.skipIf(windowsHost)(
  "reveals a WSL file in Windows File Explorer through its UNC path",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
      for (const name of ["explorer.exe", "powershell.exe", "xdg-open"]) {
        const filePath = path.join(binDir, name);
        yield* fileSystem.writeFileString(filePath, "#!/bin/sh\n");
        yield* fileSystem.chmod(filePath, 0o755);
      }

      const target = "/home/t3/workspace [draft]/author's ‘$media/clip|draft.mp4";
      let spawned: ChildProcess.StandardCommand | undefined;
      const result = yield* Effect.gen(function* () {
        const launcher = yield* ExternalLauncher.ExternalLauncher;
        const kind = yield* launcher.resolveFileManagerRevealKind();
        const editors = yield* launcher.resolveAvailableEditors();
        yield* launcher.launchEditor({ editor: "file-manager", cwd: target, reveal: true });
        return { kind, editors };
      }).pipe(
        Effect.provide(
          layerTest({
            platform: "linux",
            env: {
              PATH: binDir,
              WSL_DISTRO_NAME: "Ubuntu-24.04",
              WSL_INTEROP: "/run/WSL/1_interop",
            },
            existingPaths: [target],
            onSpawn: (command) => {
              spawned = command;
            },
          }),
        ),
      );

      assert.equal(result.kind, "file-explorer");
      assert.equal(result.editors.includes("file-manager"), true);
      assert.ok(spawned);
      assert.equal(spawned.command, "powershell.exe");
      assert.equal(spawned.options.detached, true);
      const encodedCommand = String(spawned.args[spawned.args.length - 1] ?? "");
      const decodedCommand = Buffer.from(encodedCommand, "base64").toString("utf16le");
      assert.include(decodedCommand, "'Directory', 'Folder'");
      assert.include(
        decodedCommand,
        "Invoke-Item -LiteralPath '\\\\wsl.localhost\\Ubuntu-24.04\\home\\t3\\workspace [draft]\\author''s ‘‘$media'",
      );
      assert.include(
        decodedCommand,
        "'\\\\wsl.localhost\\Ubuntu-24.04\\home\\t3\\workspace [draft]\\author''s ‘‘$media\\clip|draft.mp4'",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const STOCK_FOLDER_VERB =
  "\r\nHKEY_CLASSES_ROOT\\Directory\\shell\r\n    (Default)    REG_SZ    none\r\n\r\n";

it.effect.each([
  ["selects the file with Explorer on stock Windows", { stdout: STOCK_FOLDER_VERB }, true],
  [
    "keeps the PowerShell reveal for a replacement file manager",
    { stdout: "    (Default)    REG_SZ    open\r\n" },
    false,
  ],
  ["keeps the PowerShell reveal when the registry lookup fails", { exitCode: 1 }, false],
] as const)("%s", ([, registry, native]) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
    yield* fileSystem.writeFileString(path.join(binDir, "explorer.EXE"), "");
    const spawned: ChildProcess.StandardCommand[] = [];
    const verbatim: Array<readonly [string, ReadonlyArray<string>]> = [];
    const exit = yield* Effect.gen(function* () {
      const launcher = yield* ExternalLauncher.ExternalLauncher;
      return yield* launcher
        .launchEditor({
          editor: "file-manager",
          cwd: "C:/Users/t3/my project/a,b.ts",
          reveal: true,
        })
        .pipe(Effect.exit);
    }).pipe(
      Effect.provideService(WindowsVerbatimSpawn, (command, args) =>
        Effect.sync(() => verbatim.push([command, args])),
      ),
      Effect.provide(
        layerTest({
          platform: "win32",
          env: { PATH: binDir, PATHEXT: ".COM;.EXE;.BAT;.CMD", SYSTEMROOT: "C:\\Windows" },
          existingPaths: ["C:/Users/t3/my project/a,b.ts"],
          onSpawn: (command) => spawned.push(command),
          spawnResult: (command) => (command.command.endsWith("reg.exe") ? registry : undefined),
        }),
      ),
    );

    assert.deepEqual(
      spawned.map((command) => command.command),
      ["C:\\Windows\\System32\\reg.exe"],
    );
    if (native) {
      assert.isTrue(Exit.isSuccess(exit));
      assert.deepEqual(verbatim, [
        ["C:\\Windows\\explorer.exe", ['/select,"C:\\Users\\t3\\my project\\a,b.ts"']],
      ]);
    } else {
      assert.deepEqual(verbatim, []);
      // The PowerShell launch is reached; this host has no powershell.exe to run it.
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause);
        assert.instanceOf(error, ExternalLauncher.ExternalLauncherCommandNotFoundError);
        assert.equal(
          (error as ExternalLauncher.ExternalLauncherCommandNotFoundError).command,
          "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        );
      }
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Explorer answers /select of a missing path by opening its default folder, not the parent.
it.effect("does not ask Explorer to select a file that does not exist", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
    yield* fileSystem.writeFileString(path.join(binDir, "explorer.EXE"), "");
    const missing = path.join(binDir, "CLAUDE.md");
    const verbatim: Array<readonly [string, ReadonlyArray<string>]> = [];
    yield* Effect.gen(function* () {
      const launcher = yield* ExternalLauncher.ExternalLauncher;
      yield* launcher
        .launchEditor({ editor: "file-manager", cwd: missing, reveal: true })
        .pipe(Effect.exit);
    }).pipe(
      Effect.provideService(WindowsVerbatimSpawn, (command, args) =>
        Effect.sync(() => verbatim.push([command, args])),
      ),
      Effect.provide(
        layerTest({
          platform: "win32",
          env: { PATH: binDir, PATHEXT: ".COM;.EXE;.BAT;.CMD", SYSTEMROOT: "C:\\Windows" },
          spawnResult: (command) =>
            command.command.endsWith("reg.exe") ? { stdout: STOCK_FOLDER_VERB } : undefined,
        }),
      ),
    );

    assert.deepEqual(verbatim, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

for (const wsl of [false, true]) {
  it.effect.skipIf(windowsHost)(
    "selects a file over D-Bus on " + (wsl ? "WSLg without interop PowerShell" : "Linux"),
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const binDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-editors-" });
        for (const name of ["xdg-open", "xdg-mime", "gdbus", ...(wsl ? ["explorer.exe"] : [])]) {
          const filePath = path.join(binDir, name);
          yield* fileSystem.writeFileString(filePath, "#!/bin/sh\n");
          yield* fileSystem.chmod(filePath, 0o755);
        }
        const target = "/workspace/media/a 'quoted' \"clip\" #100% ? é\\name.mp4";
        const spawnedCommands: ChildProcess.StandardCommand[] = [];
        yield* Effect.gen(function* () {
          const launcher = yield* ExternalLauncher.ExternalLauncher;
          yield* launcher.launchEditor({ editor: "file-manager", cwd: target, reveal: true });
        }).pipe(
          Effect.provide(
            layerTest({
              platform: "linux",
              env: {
                PATH: binDir,
                WAYLAND_DISPLAY: "wayland-1",
                ...(wsl
                  ? { WSL_DISTRO_NAME: "Ubuntu-24.04", WSL_INTEROP: "/run/WSL/1_interop" }
                  : {}),
              },
              existingPaths: [target],
              onSpawn: (command) => spawnedCommands.push(command),
              spawnResult: (command) =>
                command.command === "xdg-mime"
                  ? { stdout: "com.thisisgm.flea.desktop\n" }
                  : undefined,
            }),
          ),
        );

        const reveal = spawnedCommands.find((command) => command.command === "gdbus");
        assert.ok(reveal);
        assert.deepEqual(reveal.args, [
          "call",
          "--session",
          "--dest",
          "org.freedesktop.FileManager1",
          "--object-path",
          "/org/freedesktop/FileManager1",
          "--method",
          "org.freedesktop.FileManager1.ShowItems",
          "[\"file:///workspace/media/a%20'quoted'%20%22clip%22%20%23100%25%20%3F%20%C3%A9%5Cname.mp4\"]",
          "",
        ]);
        assert.deepEqual(
          spawnedCommands.filter((command) => command.command !== "xdg-mime"),
          [reveal],
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}
