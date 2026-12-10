import { createFileRoute, redirect } from "@tanstack/react-router";

import { ConnectAgentSurface } from "../components/auth/ConnectAgentSurface";
import { researchWorkbench } from "../researchWorkbench";

export const Route = createFileRoute("/connect-agent")({
  beforeLoad: () => {
    if (!researchWorkbench.remoteConnections) throw redirect({ to: "/", replace: true });
  },
  component: ConnectAgentSurface,
});
