import type { SourceControlDriver } from "@t3tools/source-control-core/server/driver";
import { builtInSourceControlDefinitions } from "@t3tools/source-control-definitions/registry";

/** SciOn registers no code host. */
export const BUILT_IN_SOURCE_CONTROL_DRIVER_LIST: ReadonlyArray<SourceControlDriver> = [];

export const sourceControlDefinitions = builtInSourceControlDefinitions;
