import { MessageId } from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, type Screen } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { openRevertConfirm, RevertConfirmHost } from "./ChatOverlayHosts";

async function renderRevertConfirm(
  threadKey: string,
  onConfirm: (turnCount: number, messageId: MessageId) => void,
): Promise<Screen> {
  const translations = await getTranslationsSnapshot("en");
  return render(
    <GTProvider locale="en" translations={translations}>
      <AppAtomRegistryProvider>
        <RevertConfirmHost threadKey={threadKey} onConfirm={onConfirm} />
      </AppAtomRegistryProvider>
    </GTProvider>,
    { router: false },
  );
}

it("offers a conversation-only revert and no file restore", async () => {
  const threadKey = "thread-conversation-only";
  await using _screen = await renderRevertConfirm(threadKey, vi.fn());
  openRevertConfirm(threadKey, {
    turnCount: 3,
    messageId: MessageId.make("message-conversation-only"),
  });

  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Revert and keep changes", exact: true }))
    .toBeVisible();

  const dialogText = dialog.element().textContent ?? "";
  expect(dialogText).not.toContain("Revert files too");
  expect(dialogText).not.toContain("Revert repositories too");
  expect(dialog.element().querySelectorAll("button")).toHaveLength(2);
});

it("confirms with the pending turn and message, then closes", async () => {
  const threadKey = "thread-confirm";
  const turnCount = 5;
  const messageId = MessageId.make("message-confirm");
  const onConfirm = vi.fn();
  await using _screen = await renderRevertConfirm(threadKey, onConfirm);
  openRevertConfirm(threadKey, { turnCount, messageId });

  const confirmButton = page.getByRole("button", {
    name: "Revert and keep changes",
    exact: true,
  });
  await expect.element(confirmButton).toBeVisible();
  await userEvent.click(confirmButton);

  expect(onConfirm).toHaveBeenCalledExactlyOnceWith(turnCount, messageId);
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
});
