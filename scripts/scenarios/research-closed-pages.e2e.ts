/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

/** Settings pages SciOn leaves out of the sidebar. */
const CLOSED_SETTINGS = [
  "diffs",
  "source-control",
  "worktrees",
  "devices",
  "connections",
  "access",
  "labs",
  "beta",
  "scheduled-tasks",
  "secrets",
  "keybindings",
  "snap-shot",
] as const;

/** Pages for code repositories, workflows and reaching this computer from elsewhere. */
const CLOSED_PAGES = [
  "/pull-requests",
  "/issues",
  "/workflows",
  "/linked/a/b/c",
  "/connect",
  "/connect-agent",
  "/approve-agent",
  "/guest",
] as const;

const OFF_EVERY_CLOSED_PAGE =
  /^https?:\/\/[^/]+\/(?!(pull-requests|issues|workflows|linked|connect|connect-agent|approve-agent|guest)([/?#]|$))/;

test(
  "The address of a page SciOn leaves out opens the app, not that page",
  WEB,
  async ({ t3, app, browser }) => {
    await t3.project("Literature review");
    for (const page of CLOSED_SETTINGS) {
      await t3.open(`/settings/${page}`);
      await expect(browser).toHaveURL(/\/settings\/general/, { timeout: 120_000 });
    }
    await expect(browser.locator('[id="delete-confirmation"]')).toBeVisible({ timeout: 120_000 });
    // A subject's settings and the pages reached from a link on another page still open.
    for (const page of ["projects", "diagnostics", "general", "research"]) {
      await t3.open(`/settings/${page}`);
      await expect(browser).toHaveURL(new RegExp(`/settings/${page}`), { timeout: 120_000 });
    }
    for (const page of CLOSED_PAGES) {
      await t3.open(page);
      await expect(browser).toHaveURL(OFF_EVERY_CLOSED_PAGE, { timeout: 120_000 });
    }
    await app.screenshot("research-closed-pages");
  },
);
