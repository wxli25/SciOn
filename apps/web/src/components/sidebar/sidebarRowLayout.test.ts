import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  storedSidebarRowLayout,
} from "./sidebarRowLayout";

const ids = (layout: typeof DEFAULT_SIDEBAR_ROW_LAYOUT) =>
  [layout.top, layout.middle, layout.bottom, layout.hidden].map((line) =>
    line.map((token) => token.id),
  );

describe("sidebar row layout without a branch item", () => {
  it("drops a branch saved on a visible line and keeps the rest in place", () => {
    const layout = resolveSidebarRowLayout({
      top: ["projectIcon", "branch:compact", "title", "time"],
      middle: ["projectName"],
      bottom: ["environment:compact", "agents"],
      hidden: ["subagents", "pullRequest"],
    });
    expect(ids(layout)).toEqual([
      ["projectIcon", "title", "time"],
      ["projectName"],
      ["environment", "agents"],
      ["subagents", "pullRequest"],
    ]);
    const saved = storedSidebarRowLayout(layout);
    expect(saved.hidden).toEqual(["subagents", "pullRequest", "branch:wide"]);
    expect(resolveSidebarRowLayout(saved)).toEqual(layout);
  });

  it("still saves the default as an empty layout", () => {
    expect(isDefaultSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT)).toBe(true);
    expect(storedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT)).toEqual({});
    const moved = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, "agents", "hidden", 0);
    expect(isDefaultSidebarRowLayout(moved)).toBe(false);
  });
});
