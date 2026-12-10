import { expect, it } from "@effect/vitest";

import { scionBackground } from "./scionBackground.ts";

it("leaves every piece of T3's background work off", () => {
  expect(Object.entries(scionBackground).filter(([, on]) => on)).toEqual([]);
});
