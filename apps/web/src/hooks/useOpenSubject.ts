import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS, type ScopedProjectRef } from "@t3tools/contracts";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { Predicate } from "effect";
import { useGT, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { projectEnvironment } from "../state/projects";
import { environmentServerConfigsAtom } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";

// The sidebar and palette share navigation. A slow reply from either must not reopen an older subject.
const latestOpen = new WeakMap<AnyRouter, symbol>();
const CONNECT_WAIT_MS = 15_000;
const CONNECT_RETRY_MS = 500;

function notConnectedYet(result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return false;
  return Predicate.isTagged(squashAtomCommandFailure(result), "EnvironmentRpcUnavailableError");
}

export function useOpenSubject() {
  const router = useRouter();
  const gt = useGT();
  const m = useMessages();
  const open = useAtomCommand(projectEnvironment.openSubject, { reportFailure: false });

  return async (ref: ScopedProjectRef) => {
    const request = Symbol();
    latestOpen.set(router, request);
    const location = router.latestLocation;
    const superseded = () =>
      latestOpen.get(router) !== request || router.latestLocation.pathname !== location.pathname;
    const attempt = () => {
      const config = appAtomRegistry.get(environmentServerConfigsAtom).get(ref.environmentId);
      return open({
        environmentId: ref.environmentId,
        input: {
          projectId: ref.projectId,
          preferredModel: resolveProjectDefaultProviderModelSelection(
            config?.providers ?? [],
            config?.settings ?? DEFAULT_SERVER_SETTINGS,
            ref.projectId,
          ),
        },
      });
    };
    let result = await attempt();
    // Right after launch the window lists saved subjects before its local service has connected.
    for (
      let waited = 0;
      waited < CONNECT_WAIT_MS && !superseded() && notConnectedYet(result);
      waited += CONNECT_RETRY_MS
    ) {
      await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_MS));
      if (superseded()) return;
      result = await attempt();
    }
    if (superseded()) return;
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Failed to open subject"),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
          }),
        );
      }
      return;
    }
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(ref.environmentId, result.value.threadId)),
    });
  };
}
