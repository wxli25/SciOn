import { createFileRoute, redirect } from "@tanstack/react-router";

// Bookmarks for retired linked conversations open the workbench.
export const Route = createFileRoute("/_chat/linked/$")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
