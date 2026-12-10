/** Product-level visibility of T3 controls in the subject workspace. Agent tools use their own capabilities. */
export const researchWorkbench = {
  sourceControl: false,
  terminalLauncher: false,
  remoteConnections: false,
  /** T3's setup page, phone app, `t3` command, privacy policy and requests for its own project. */
  upstreamServices: false,
  /** The annotation overlay's panel that restyles a picked element, for asking for a change to a page's code. */
  pageRestyling: false,
  /** Opening a file or folder in a code editor such as VS Code. Off, only the system's file manager is offered. */
  codeEditors: false,
  /**
   * Every menu entry T3 has. Off, the menus leave out putting a thread aside until later, a
   * thread's id, restarting an agent's session, and the palette's switch of the theme editor.
   */
  fullMenus: false,
  /** Every setting T3 has. Off, those named in `settings/lightSettings.ts` are left out. */
  fullSettings: false,
  /** Capturing another app's window into the composer with a system-wide shortcut. */
  windowCapture: false,
  /** The page of multi-step workflow runs, which Labs turns on. */
  workflows: false,
};
