import { createFileRoute, redirect } from "@tanstack/react-router";

// An address of a settings page SciOn no longer has opens General.
export const Route = createFileRoute("/_chat/settings/$")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/general", replace: true });
  },
});
