import { createFileRoute, redirect } from "@tanstack/react-router";

import { IssuesPage } from "../components/issue/IssuesPage";
import { issuesSearchFromUrl } from "../components/issue/issuesSearch.logic";
import { researchWorkbench } from "../researchWorkbench";

export const Route = createFileRoute("/_chat/issues")({
  beforeLoad: () => {
    if (!researchWorkbench.sourceControl) throw redirect({ to: "/", replace: true });
  },
  validateSearch: issuesSearchFromUrl,
  component: IssuesPage,
});
