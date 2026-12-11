import { expect, it } from "@effect/vitest";

import {
  BUILT_IN_SECRET_PROVIDER_DRIVER_LIST,
  secretProviderDefinitions,
} from "./secretProviderDefinitions.ts";

it("registers no built-in secret providers after removing the credentials feature", () => {
  expect(BUILT_IN_SECRET_PROVIDER_DRIVER_LIST).toEqual([]);
  expect(secretProviderDefinitions.definitions).toEqual([]);
});
