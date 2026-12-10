/**
 * Background work T3 Code starts by itself that SciOn leaves off. An entry goes away together
 * with the code it gates, when that feature is removed.
 */
export const scionBackground: Readonly<Record<ScionBackgroundWork, boolean>> = {
  /** Fetching an open folder's Git remote on a timer. Local status still follows the files. */
  gitRemotePolling: false,
  /** Pulling projects that have automatic pull on, at startup and on a timer. */
  autoPull: false,
  /** Syncing and watching pull requests, and pruning their cache. */
  pullRequests: false,
  /** Running scheduled tasks and the webhooks that start them. */
  scheduledTasks: false,
  /** Following delegated tasks and thread moves on linked machines. */
  linkedEnvironments: false,
  /** T3 Connect: restoring the tunnel and checking that other devices can reach this server. */
  cloudLink: false,
  /** Looking for local web servers to offer in the browser panel. */
  portScanning: false,
  /** Deriving milestones from what threads do. */
  milestones: false,
  /** Sending usage statistics to T3's server. */
  usageStatistics: false,
  /** Fetching the model list from T3's repository. The list shipped with the build is used. */
  remoteModelManifest: false,
};

type ScionBackgroundWork =
  | "gitRemotePolling"
  | "autoPull"
  | "pullRequests"
  | "scheduledTasks"
  | "linkedEnvironments"
  | "cloudLink"
  | "portScanning"
  | "milestones"
  | "usageStatistics"
  | "remoteModelManifest";
