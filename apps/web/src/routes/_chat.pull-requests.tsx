import { createFileRoute, redirect } from "@tanstack/react-router";

// Bookmarks from earlier builds should open the workbench.
export const Route = createFileRoute("/_chat/pull-requests")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
