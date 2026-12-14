import { PrimaryConnectionTarget, RelayConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveRemoteOpenState } from "./remoteOpen";

const environmentId = EnvironmentId.make("environment-1");

const primaryTarget = (httpBaseUrl: string) =>
  new PrimaryConnectionTarget({
    environmentId,
    label: "sol",
    httpBaseUrl,
    wsBaseUrl: httpBaseUrl.replace("http", "ws"),
  });
describe("resolveRemoteOpenState", () => {
  it("keeps exec behavior for a loopback primary target", () => {
    expect(
      resolveRemoteOpenState({
        target: primaryTarget("http://127.0.0.1:8000"),
        isDesktopRenderer: false,
        hostEnvironmentId: null,
      }),
    ).toEqual({ mode: "local-exec" });
  });

  it("keeps exec behavior for the desktop app's own primary even on a NAT URL", () => {
    // wsl-only binds the desktop-owned primary to its WSL2 NAT address.
    expect(
      resolveRemoteOpenState({
        target: primaryTarget("http://172.29.112.1:14369"),
        isDesktopRenderer: true,
        hostEnvironmentId: null,
      }),
    ).toEqual({ mode: "local-exec" });
  });

  it("keeps exec behavior for the environment that owns the desktop's T3 home", () => {
    expect(
      resolveRemoteOpenState({
        target: new RelayConnectionTarget({ environmentId, label: "sol" }),
        isDesktopRenderer: true,
        hostEnvironmentId: environmentId,
      }),
    ).toEqual({ mode: "local-exec" });
  });

  it("does not offer local shell actions to a network client", () => {
    expect(
      resolveRemoteOpenState({
        target: primaryTarget("https://remote.test"),
        isDesktopRenderer: false,
        hostEnvironmentId: null,
      }),
    ).toEqual({ mode: "remote-unavailable" });
  });
});
