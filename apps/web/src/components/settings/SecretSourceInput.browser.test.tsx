import { SecretProviderId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SecretSourceInput } from "./SecretSourceInput";

const legacyReference = {
  provider: SecretProviderId.make("personal"),
  reference: "op://Private/OpenAI/credential",
};

describe("SecretSourceInput", () => {
  it("offers no provider picker for a direct value with no supported providers", async () => {
    await using screen = await render(
      <SecretSourceInput
        aria-label="API key"
        value=""
        sources={[]}
        onCommit={() => {}}
        onSecretChange={() => {}}
      />,
    );
    await expect
      .element(screen.getByRole("combobox", { name: "API key source" }))
      .not.toBeInTheDocument();
  });

  it("clears a saved reference to a removed provider", async () => {
    const onSecretChange = vi.fn();
    await using screen = await render(
      <SecretSourceInput
        aria-label="API key"
        value={legacyReference}
        sources={[]}
        onCommit={() => {}}
        onSecretChange={onSecretChange}
      />,
    );
    const reference = screen.getByRole("textbox", { name: "API key reference" });
    await expect.element(reference).toHaveValue(legacyReference.reference);
    await userEvent.clear(reference);
    await userEvent.keyboard("{Enter}");
    expect(onSecretChange).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("lets the user replace a removed provider reference with a directly entered value", async () => {
    const onSecretChange = vi.fn();
    const onValidityChange = vi.fn();
    await using screen = await render(
      <SecretSourceInput
        aria-label="API key"
        value={legacyReference}
        sources={[]}
        onCommit={() => {}}
        onSecretChange={onSecretChange}
        onValidityChange={onValidityChange}
      />,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "API key source" }));
    await userEvent.click(screen.getByRole("option", { name: "Value", exact: true }));
    expect(onSecretChange).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
  });
});
