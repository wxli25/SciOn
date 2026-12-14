import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { LocalEnvironmentOff } from "./LocalEnvironmentOff";

vi.mock("./WorkspacePageHeader", () => ({ WorkspacePageHeader: () => null }));

it("only starts the local environment on request and lets the user retry a failed restart", async () => {
  const enable = vi.fn().mockRejectedValueOnce(new Error("not saved")).mockResolvedValue(undefined);
  vi.stubGlobal("desktopBridge", { setLocalEnvironmentEnabled: enable });
  try {
    await using _screen = await render(<LocalEnvironmentOff />);
    const button = page.getByRole("button", { name: "Enable and restart" });
    expect(enable).not.toHaveBeenCalled();
    await button.click();
    await expect
      .element(page.getByText("Could not enable this computer. Try again."))
      .toBeVisible();
    await button.click();
    expect(enable.mock.calls).toEqual([[true], [true]]);
    await expect.element(button).toBeDisabled();
  } finally {
    vi.unstubAllGlobals();
  }
});
