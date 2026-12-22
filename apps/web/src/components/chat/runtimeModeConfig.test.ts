import { describe, expect, it } from "vite-plus/test";

import { resolveRuntimeModeOptions, runtimeModeOptions } from "./runtimeModeConfig";

describe("resolveRuntimeModeOptions", () => {
  it("keeps a mode the provider cannot run in this folder listed, disabled with the reason", () => {
    const options = resolveRuntimeModeOptions(runtimeModeOptions, undefined, undefined, [
      { mode: "auto", reason: "project-settings" },
    ]);
    expect(options.map((option) => [option.mode, option.disabledReason])).toEqual([
      ["approval-required", undefined],
      ["auto-accept-edits", undefined],
      ["auto", "This subject's Claude settings turn auto mode off."],
      ["full-access", undefined],
    ]);
  });
});
