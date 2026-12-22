import {
  isDefaultSidebarRowLayout as isSharedDefaultLayout,
  resolveSidebarRowLayout as resolveSharedLayout,
  storedSidebarRowLayout as storedSharedLayout,
  type SidebarRowLayout,
  type SidebarRowToken,
  type StoredSidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";

export * from "@t3tools/client-runtime/thread-row-layout";

const withoutBranch = (tokens: ReadonlyArray<SidebarRowToken>) =>
  tokens.filter((token) => token.id !== "branch");

/** The shared layout still has a branch item, which web rows never show, wherever it was saved. */
export function resolveSidebarRowLayout(stored: StoredSidebarRowLayout): SidebarRowLayout {
  const layout = resolveSharedLayout(stored);
  return {
    ...layout,
    top: withoutBranch(layout.top),
    middle: withoutBranch(layout.middle),
    bottom: withoutBranch(layout.bottom),
    hidden: withoutBranch(layout.hidden),
  };
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT = resolveSidebarRowLayout({});

// The shared default hides the branch, so a layout has to list it there to equal the default.
const withHiddenBranch = (layout: SidebarRowLayout): SidebarRowLayout => ({
  ...layout,
  hidden: [...withoutBranch(layout.hidden), { id: "branch", form: "wide", key: "branch" }],
});

export function isDefaultSidebarRowLayout(layout: SidebarRowLayout): boolean {
  return isSharedDefaultLayout(withHiddenBranch(layout));
}

export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  return storedSharedLayout(withHiddenBranch(layout));
}

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short name
 * keeps its full width beside a long one. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
