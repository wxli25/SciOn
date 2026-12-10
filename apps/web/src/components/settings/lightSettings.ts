import { researchWorkbench } from "~/researchWorkbench";

/**
 * Settings SciOn leaves out so the pages stay light for a researcher. What stays is what a
 * researcher has to set for the app to work, a preference people differ on and notice, or a
 * choice about privacy or spending. Each one left out keeps working with its default;
 * `researchWorkbench.fullSettings` brings them all back.
 */
export const LIGHT_SETTINGS_LEFT_OUT = {
  /** Rows, by their id in the settings search. */
  rows: [
    // General: repositories on several machines, the terminal, and choices with a fine default.
    "project-grouping",
    "terminal-close-confirmation",
    "working-shelf",
    "in-app-notifications",
    "time-format",
    "unpin-confirmation",
    "quit-confirmation",
    // Appearance: T3's release channels, branch controls, and fine tuning of the look.
    "environment-identification",
    "composer-context",
    "terminal-font",
    "setting-appearance-contrast",
    "setting-glass-opacity",
    "html-preview-width",
    "thread-details-items",
    "sidebar-row-layout",
    "effort-display",
    "panel-animations",
    "prompt-font",
    "code-font",
    "separate-fonts",
    "font-smoothing",
    "word-wrap",
    // Chat: how the composer and side conversations behave, and what a screen reader is told.
    "skills-in-slash-menu",
    "composer-rich-text",
    "side-thread-open-target",
    "screen-reader-announcements",
    "screen-reader-window-title",
    // Voice: cleanup by a model and tuning of the transcription.
    "speech-post-processing",
    "speech-post-processing-model",
    "speech-correction-word",
    "speech-silence-filtering",
    "remove-filler-words",
    "speech-hardware",
    "speech-streaming",
    "transcription-test",
    // Agents: a quota hub, a model reached with an API key, and background upkeep.
    "usage-providers",
    "text-generators",
    "compact-idle-threads",
    "provider-health-check-interval",
    // Conversations: pull requests, worktrees, snoozing and how titles are written.
    "auto-settle-merged-threads",
    "keep-threads-with-pull-requests",
    "new-threads",
    "snooze-options",
    "snooze-limited-threads",
    "response-streaming",
    "add-project-starts-in",
    "text-generation-model",
    "thread-title-instructions",
    // Browser: page sizes for building websites, recordings, and defaults of new tabs.
    "browser-default-viewport",
    "browser-default-zoom",
    "browser-default-appearance",
    "browser-auto-show-floating-preview",
    "browser-recording-frame-rate",
    "browser-recording-key-presses",
    "browser-recording-mouse-presses",
    // Maintenance: upkeep that runs by itself, and exports for developers.
    "git-fetch-interval",
    "provider-update-checks",
    "continue-threads-after-server-update",
    "keep-awake-while-agents-work",
    "background-activity",
    "telemetry-export",
  ],
  /** Sections whose rows are all left out; they have no entry of their own in the search. */
  sections: [
    "browser-recordings",
    "side-threads",
    "screen-reader",
    "new-projects",
    "snooze",
    "text-generation",
    "updates",
    "background",
  ],
  /**
   * T3's trial features, its scheduled runs and its vault of keys; the editor of keyboard
   * shortcuts, and the capture of other windows, which waits for the trial to say whether it stays.
   */
  pages: [
    "/settings/labs",
    "/settings/scheduled-tasks",
    "/settings/secrets",
    "/settings/keybindings",
    "/settings/snap-shot",
  ],
} as const;

const leftOut: ReadonlySet<string> = new Set([
  ...LIGHT_SETTINGS_LEFT_OUT.rows,
  ...LIGHT_SETTINGS_LEFT_OUT.sections,
  ...LIGHT_SETTINGS_LEFT_OUT.pages,
]);

/** Whether a row or section with this id, or the page at this path, is left out. */
export const isSettingLeftOut = (id: string | undefined) =>
  !researchWorkbench.fullSettings && id !== undefined && leftOut.has(id);
