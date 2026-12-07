import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS, type ScopedProjectRef } from "@t3tools/contracts";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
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

export function useOpenSubject() {
  const router = useRouter();
  const gt = useGT();
  const m = useMessages();
  const open = useAtomCommand(projectEnvironment.openSubject, { reportFailure: false });

  return async (ref: ScopedProjectRef) => {
    const request = Symbol();
    latestOpen.set(router, request);
    const location = router.latestLocation;
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(ref.environmentId);
    const result = await open({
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
    if (latestOpen.get(router) !== request || router.latestLocation.pathname !== location.pathname)
      return;
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Failed to open project"),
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
