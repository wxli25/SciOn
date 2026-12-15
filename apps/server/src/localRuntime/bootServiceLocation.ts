import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import { systemdUnitDirectoryOf } from "./serviceProtocol.ts";

const BOOT_SERVICE_NAME = "t3code";
export const BOOT_SERVICE_UNIT_FILE = `${BOOT_SERVICE_NAME}.service`;
// `.service` suffix keeps the label distinct from the desktop app's bundle id
// (com.t3tools.t3code), so launchd and TCC records never collide.
export const BOOT_SERVICE_LAUNCHD_LABEL = "com.t3tools.t3code.service";
export const BOOT_SERVICE_PLIST_FILE = `${BOOT_SERVICE_LAUNCHD_LABEL}.plist`;
/** Task Scheduler keeps its own copy; this one lets status and repair read the task back. */
export const BOOT_SERVICE_TASK_FILE = `${BOOT_SERVICE_NAME}-task.xml`;

export const defaultSystemdUnitDir = (path: Path.Path, homeDir: string, xdgConfigHome: string) =>
  path.join(
    path.isAbsolute(xdgConfigHome) ? xdgConfigHome : path.join(homeDir, ".config"),
    "systemd",
    "user",
  );

export const scheduledTaskPath = (path: Path.Path, localAppData: string) =>
  path.join(localAppData, "t3code", BOOT_SERVICE_TASK_FILE);

export const launchdPlistPath = (path: Path.Path, homeDir: string) =>
  path.join(homeDir, "Library", "LaunchAgents", BOOT_SERVICE_PLIST_FILE);

const decodeSystemdUnitPaths = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ data: Schema.Array(Schema.String) })),
);

// The manager may not share the installer's environment; JSON preserves spaces in its paths.
export const readSystemdUnitDirectory = Effect.fn(
  "localRuntime.boot_service_location.read_systemd_unit_directory",
)(
  function* (runner: ProcessRunner.ProcessRunner["Service"]) {
    const result = yield* runner.run({
      command: "busctl",
      args: [
        "--user",
        "--json=short",
        "get-property",
        "org.freedesktop.systemd1",
        "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager",
        "UnitPath",
      ],
      timeout: Duration.seconds(5),
    });
    if (result.code !== 0) return undefined;
    const { data } = yield* decodeSystemdUnitPaths(result.stdout);
    return systemdUnitDirectoryOf(data);
  },
  Effect.orElseSucceed(() => undefined),
);

/** Where this platform's service manager keeps the unit, whether or not one is installed. */
export const bootServiceUnitPath = Effect.fn("localRuntime.boot_service_location.unit_path")(
  function* () {
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const homeDir = yield* HostProcess.HomeDirectory;
    if (homeDir === "") return undefined;
    if (platform === "darwin") return launchdPlistPath(path, homeDir);
    if (platform === "win32") {
      const localAppData = (yield* HostProcess.Environment).LOCALAPPDATA ?? "";
      return localAppData === "" ? undefined : scheduledTaskPath(path, localAppData);
    }
    if (platform !== "linux") return undefined;
    const unitDir =
      (yield* readSystemdUnitDirectory(yield* ProcessRunner.ProcessRunner)) ??
      defaultSystemdUnitDir(path, homeDir, (yield* HostProcess.Environment).XDG_CONFIG_HOME ?? "");
    return path.join(unitDir, BOOT_SERVICE_UNIT_FILE);
  },
);
