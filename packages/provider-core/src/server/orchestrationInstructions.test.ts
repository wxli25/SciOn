import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("orchestration instructions after device removal", () => {
  it("keeps orchestration guidance without advertising removed device tools", () => {
    for (const legacyDeviceAccess of [false, true]) {
      const text = t3OrchestrationSystemPrompt(true, legacyDeviceAccess)!;
      assert.include(text, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.notInclude(text, "device_open");
      assert.notInclude(text, "agent-device");
    }
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));
  });

  it("does not reinject ACP instructions when only a legacy device flag changes", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    assert.equal(
      t3AcpPromptWithInstructions({
        prompt: "Continue.",
        state: { ...state, hasDeviceTools: true },
        previousState: state,
      }),
      "Continue.",
    );
    const first = t3AcpPromptWithInstructions({ prompt: "Read this paper.", state });
    assert.include(first, "Read this paper.");
    assert.notInclude(first, "device_open");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(first, "tool_call(");
  });

  it("still delivers a provider's own guidance after orchestration was delivered", () => {
    const input = {
      prompt: "Continue.",
      hasT3Mcp: true,
      hasDeviceTools: true,
      orchestrationDelivered: true,
      deviceInstructionsDelivered: false,
      providerInstructions: "Mark awaited shells.",
    };
    const text = t3OrchestrationPrompt(input);
    assert.include(text, "Mark awaited shells.");
    assert.notInclude(text, "device_open");
    assert.equal(
      t3OrchestrationPrompt({ ...input, providerInstructionsDelivered: true }),
      "Continue.",
    );
  });
});
