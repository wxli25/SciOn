import { type EnvironmentId } from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { msg } from "gt-react";

import { isElectron } from "~/env";
import { m } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";
import { useEnvironment } from "~/state/environments";

import {
  resolveReachableExternalServerUrl,
  tunnelsEnvironmentLoopback,
} from "./browserTargetResolver";

/** The port of an http(s) URL on localhost, 127.0.0.1 or ::1; null for any other URL. */
export function loopbackWebPort(url: string): number | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isLoopbackHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

/**
 * Never open a remote environment’s loopback address on this computer.
 */
export function useOpenInSystemBrowser(
  environmentId: EnvironmentId | null,
): (url: string) => Promise<void> {
  const environment = useEnvironment(environmentId);
  return async (url) => {
    const api = readLocalApi();
    if (!api) throw new Error(m(msg("Link opening is unavailable.")));
    const port = loopbackWebPort(url);
    if (environmentId === null || port === null) {
      await api.shell.openExternal(url);
      return;
    }
    const unreachable = () =>
      new Error(
        m(msg("localhost:{port} is on another machine and cannot be opened here.", { port })),
      );
    if (!isElectron) {
      // The web client can only use an address it can reach directly.
      let reachable: string;
      try {
        reachable = resolveReachableExternalServerUrl(environmentId, url);
      } catch {
        throw unreachable();
      }
      await api.shell.openExternal(reachable);
      return;
    }
    if (!tunnelsEnvironmentLoopback(environment?.entry.target)) {
      await api.shell.openExternal(url);
      return;
    }
    throw unreachable();
  };
}
