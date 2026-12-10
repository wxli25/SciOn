import { createFileRoute, redirect } from "@tanstack/react-router";

import { GuestPage } from "../components/guest/GuestPage";
import { researchWorkbench } from "../researchWorkbench";

export const Route = createFileRoute("/guest")({
  beforeLoad: () => {
    if (!researchWorkbench.remoteConnections) throw redirect({ to: "/", replace: true });
  },
  component: GuestPage,
});
