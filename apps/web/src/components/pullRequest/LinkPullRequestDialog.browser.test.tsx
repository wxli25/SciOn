import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const linking = vi.hoisted(() => ({
  changeLink: vi.fn<(...args: unknown[]) => Promise<void>>(),
}));

vi.mock(import("~/hooks/usePullRequestLinking"), async (original) => ({
  ...(await original()),
  usePullRequestLinking: (() => ({
    mode: "multiple",
    canLink: () => true,
    changeLink: linking.changeLink,
  })) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
  useThreadShell: () => null,
}));

import { RegistryContext } from "@effect/atom-react";
import { initializeI18n } from "~/i18n/initializeI18n";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { act, render } from "../../../test/render";
import { LinkPullRequestDialogHost, openLinkPullRequestDialog } from "./LinkPullRequestDialog";

async function openDialog() {
  linking.changeLink.mockReset().mockResolvedValue(undefined);
  appAtomRegistry.reset();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => appAtomRegistry.reset());
  const screen = stack.use(
    await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <LinkPullRequestDialogHost />
      </RegistryContext.Provider>,
    ),
  );
  await act(() =>
    openLinkPullRequestDialog({
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
    }),
  );
  const owned = stack.move();
  return {
    ...screen,
    input: page.getByPlaceholder("Pull request URL or #42"),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

it("focuses the reference input when the dialog opens", async () => {
  await using dialog = await openDialog();
  await expect.element(dialog.input).toHaveFocus();
});

it("shows the number error in the UI language when the thread has no repository", async () => {
  // GTProvider leaves its locale in a cookie; this sets it back to English.
  initializeI18n(() => {});
  linking.changeLink.mockReset().mockResolvedValue(undefined);
  appAtomRegistry.reset();
  const translations = await getTranslationsSnapshot("zh");
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <GTProvider locale="zh" translations={translations}>
        <LinkPullRequestDialogHost />
      </GTProvider>
    </RegistryContext.Provider>,
  );
  await act(() =>
    openLinkPullRequestDialog({
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
    }),
  );

  await page.getByRole("textbox").fill("123");
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByText("请粘贴完整的 pull request URL；此会话没有可用于解析编号的仓库。"))
    .toBeVisible();
  expect(page.getByText(/this thread has no repository/).query()).toBeNull();
  initializeI18n(() => {});
  appAtomRegistry.reset();
});
