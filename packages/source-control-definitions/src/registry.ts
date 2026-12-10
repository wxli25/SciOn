import { makeSourceControlDefinitionRegistry } from "@t3tools/source-control-core/shared/definition";

/** SciOn knows no code host: a subject's folder is a plain folder, whatever remote it has. */
export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry([], {
  claimChangeRequestUrlsFirst: [],
  recognizeRemotesIn: [],
});
