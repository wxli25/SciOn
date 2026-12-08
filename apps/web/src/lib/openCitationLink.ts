import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { useNavigate } from "@tanstack/react-router";

import { assistantCitationNavigation } from "./assistantCitationNavigation";

/**
 * Opens the source of a citation link written outside chat Markdown, such as the paper and page
 * under a value on a rendered chart. Returns whether `href` was such a link.
 */
export function useOpenCitationLink() {
  const navigate = useNavigate();
  return (href: string) => {
    const citation = parseAssistantCitationHref(href);
    if (citation === null) return false;
    // A side chat quote lands on its own route first, which moves it to its parent's tab.
    void navigate(assistantCitationNavigation(citation, null));
    return true;
  };
}
