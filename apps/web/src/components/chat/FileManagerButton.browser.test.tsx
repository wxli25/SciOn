import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { FileManagerButton } from "./FileManagerButton";

const state = vi.hoisted(() => ({ allowed: true, local: true, open: vi.fn() }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.allowed }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.open }));
vi.mock("../../state/shell", () => ({ shellEnvironment: { openInEditor: {} } }));
vi.mock("../../remoteOpen", () => ({
  useRemoteOpenResolution: () => ({
    isResolved: true,
    state: { mode: state.local ? "local-exec" : "remote-unavailable" },
  }),
}));
const environmentId = EnvironmentId.make("local");
const props = {
  environmentId,
  availableEditors: ["vscode", "file-manager"],
  openInCwd: "/work",
} as const;
it.each(["open", "reveal"] as const)("uses only the local file manager for %s", async (action) => {
  state.open.mockClear();
  await using screen = await render(<FileManagerButton {...props} fileManagerAction={action} />);
  const buttons = screen.container.querySelectorAll("button");
  expect(buttons.length).toBe(1);
  await act(async () => buttons[0]!.click());
  expect(state.open).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: {
      cwd: "/work",
      editor: "file-manager",
      ...(action === "reveal" ? { reveal: true } : {}),
    },
  });
});
it("offers no substitute when only a legacy editor is advertised", async () => {
  await using screen = await render(<FileManagerButton {...props} availableEditors={["vscode"]} />);
  expect(screen.container.querySelector("button")).toBeNull();
});
it("disables local actions without permission", async () => {
  state.allowed = false;
  try {
    await using screen = await render(<FileManagerButton {...props} />);
    expect(screen.container.querySelector("button")?.disabled).toBe(true);
  } finally {
    state.allowed = true;
  }
});
it("hides the action on a network connection", async () => {
  state.local = false;
  try {
    await using screen = await render(<FileManagerButton {...props} />);
    expect(screen.container.querySelector("button")).toBeNull();
  } finally {
    state.local = true;
  }
});
