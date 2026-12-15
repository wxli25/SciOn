import {
  DESKTOP_UPDATE_IN_PROGRESS_MARKER_FILE,
  ServerSelfUpdateError,
  type ServerSelfUpdateCapability,
  type ServerSelfUpdateInput,
  type ServerSelfUpdateProgressStage,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import { HttpClient } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as DesktopUpdateMarker from "../desktopUpdate/DesktopUpdateMarker.ts";
import type * as ProcessRunner from "../processRunner.ts";
import type * as ServiceLauncherClient from "../localRuntime/serviceLauncherClient.ts";
import { isExactServiceVersion } from "../localRuntime/serviceProtocol.ts";
import { ensurePinnedRuntimeInstalled, isUnpublishedRelease } from "./pinnedRuntime.ts";
import { runStagedServicePreflight } from "./servicePreflight.ts";

/**
 * T3's cloud/boot-service self-update: downloads a t3 runtime from the release feed and asks the
 * installed service launcher to switch to it. Desktop-managed updates stay in the local module.
 */
export const updateBootService = Effect.fn("cloud.server_self_update.update_boot_service")(
  function* (params: {
    readonly input: ServerSelfUpdateInput;
    readonly reportProgress: (
      stage: ServerSelfUpdateProgressStage,
    ) => Effect.Effect<void, ServerSelfUpdateError>;
    readonly onHandoffAccepted: () => Effect.Effect<void>;
    readonly serverConfig: ServerConfig.ServerConfig["Service"];
    readonly launcher: Pick<
      ServiceLauncherClient.ServiceLauncherClient["Service"],
      "protocol" | "requestUpdate"
    >;
    readonly runner: ProcessRunner.ProcessRunner["Service"];
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly httpClient: HttpClient.HttpClient;
    readonly capability: ServerSelfUpdateCapability | null;
    readonly mirror: { readonly organization: string; readonly feedUrl: string } | undefined;
    readonly releaseBaseUrl: string | undefined;
    readonly inFlight: Ref.Ref<boolean>;
    readonly trackSwitchBlockReason: (input: ServerSelfUpdateInput) => string | null;
  }) {
    const {
      input,
      reportProgress,
      onHandoffAccepted,
      serverConfig,
      launcher,
      runner,
      fs,
      path,
      platform,
      arch,
      httpClient,
      capability,
      mirror,
      releaseBaseUrl,
      inFlight,
    } = params;
    const failWith = (reason: string, cause?: unknown) =>
      cause === undefined
        ? new ServerSelfUpdateError({ reason })
        : new ServerSelfUpdateError({ reason, cause });
    const crossesTrackUnsafely = params.trackSwitchBlockReason;

    // The target must accept the launcher that will run it, which can be older than this server.
    const launcherProtocol = launcher.protocol;
    if (capability !== "boot-service" || launcherProtocol === undefined) {
      return yield* failWith(
        "Remote updates require the T3 Code background service. Run `t3 service install` on the server machine.",
      );
    }

    const unsafeCrossing = crossesTrackUnsafely(input);
    if (unsafeCrossing !== null) return yield* failWith(unsafeCrossing);
    const targetVersion = input.targetVersion.trim();
    if (!isExactServiceVersion(targetVersion)) {
      return yield* failWith(`'${targetVersion}' is not an exact t3 version.`);
    }
    if (yield* Ref.getAndSet(inFlight, true)) {
      return yield* failWith("A server update is already in progress.");
    }

    return yield* Effect.gen(function* () {
      yield* reportProgress("downloading");
      const paths = yield* ensurePinnedRuntimeInstalled({
        baseDir: serverConfig.baseDir,
        version: targetVersion,
        fs,
        path,
        runner,
        httpClient,
        platform,
        arch,
        releaseBaseUrl,
        requirePublishedRelease: mirror !== undefined,
        validate: (runtime) =>
          runStagedServicePreflight({
            runner,
            runtime,
            targetVersion,
            databasePath: serverConfig.dbPath,
            launcherProtocol,
          }),
      }).pipe(
        Effect.mapError((error) => {
          if (error._tag === "PinnedRuntimePreflightBlockedError") {
            return failWith(error.reason, error);
          }
          if (mirror !== undefined && isUnpublishedRelease(error)) {
            return failWith(
              `${mirror.organization}'s update mirror has no t3@${targetVersion} for this machine.`,
              error,
            );
          }
          const downloadFailure = [
            error.httpStatus === undefined ? undefined : `HTTP ${error.httpStatus}`,
            error.downloadHost === undefined ? undefined : `from ${error.downloadHost}`,
          ]
            .filter((part) => part !== undefined)
            .join(" ");
          return failWith(
            `Could not prepare t3@${targetVersion} while ${error.step}${downloadFailure ? ` (${downloadFailure})` : ""}.`,
            error,
          );
        }),
      );

      if (input.stageOnly === true) {
        yield* Ref.set(inFlight, false);
        return { targetVersion, method: "boot-service" as const };
      }
      yield* reportProgress("installing");
      const updateId = yield* Effect.uninterruptible(
        launcher.requestUpdate({ targetVersion, dbPath: serverConfig.dbPath }).pipe(
          Effect.mapError((error) =>
            failWith(
              error._tag === "ServiceLauncherRejectedError"
                ? error.reason
                : "Could not ask the service launcher to activate the prepared update.",
              error,
            ),
          ),
          // The launcher stops this server next; one from before its serving lock holds nothing
          // until the new server starts, so this marker is what an SSH launch waits on.
          Effect.tap(() =>
            DesktopUpdateMarker.publish(
              path.join(serverConfig.baseDir, "runtime", DESKTOP_UPDATE_IN_PROGRESS_MARKER_FILE),
            ).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.ignore({ log: true })),
          ),
          Effect.tap(() => onHandoffAccepted()),
        ),
      );

      yield* Effect.logInfo("Server update prepared; handing off to the service launcher.", {
        updateId,
        targetVersion,
        runtimePath: paths.entryPath,
      });
      return { targetVersion, method: "boot-service" as const, updateId };
    }).pipe(Effect.onError(() => Ref.set(inFlight, false)));
  },
);
