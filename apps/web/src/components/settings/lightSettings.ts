import { researchWorkbench } from "~/researchWorkbench";

/**
 * Settings SciOn leaves out so the pages stay light for a researcher. Each keeps working with its
 * default; `researchWorkbench.fullSettings` brings them all back.
 */
export const LIGHT_SETTINGS_LEFT_OUT = {
  /** Rows, by their id in the settings search. */
  rows: [
    // Repositories on several machines, and the terminal, which SciOn does not offer.
    "project-grouping",
    "terminal-close-confirmation",
    "terminal-font",
    // T3's release channels, and the branch and worktree controls under the composer.
    "environment-identification",
    "composer-context",
    // A quota hub and a model reached with an API key, beside the agents the user signed in to.
    "usage-providers",
    "text-generators",
    // Pull requests and worktrees.
    "auto-settle-merged-threads",
    "keep-threads-with-pull-requests",
    "new-threads",
    "git-fetch-interval",
    // Page sizes for building websites, recordings of the browser, and exports for developers.
    "browser-default-viewport",
    "browser-recording-frame-rate",
    "browser-recording-key-presses",
    "browser-recording-mouse-presses",
    "telemetry-export",
  ],
  /** Sections whose rows are all left out. */
  sections: ["browser-recordings"],
  /** T3's trial features, its scheduled runs and its vault of keys. */
  pages: ["/settings/labs", "/settings/scheduled-tasks", "/settings/secrets"],
} as const;

const leftOut: ReadonlySet<string> = new Set([
  ...LIGHT_SETTINGS_LEFT_OUT.rows,
  ...LIGHT_SETTINGS_LEFT_OUT.sections,
  ...LIGHT_SETTINGS_LEFT_OUT.pages,
]);

/** Whether a row or section with this id, or the page at this path, is left out. */
export const isSettingLeftOut = (id: string | undefined) =>
  !researchWorkbench.fullSettings && id !== undefined && leftOut.has(id);
