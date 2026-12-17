import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  serializeTableElementToCsv,
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "../../markdown-clipboard";
import { MarkdownThreadLink } from "./MarkdownThreadLink";

const state = vi.hoisted(() => ({
  reply: null as unknown,
  cached: null as unknown,
}));
vi.mock(import("../../state/entities"), () => ({
  useThreadShell: ((ref: { environmentId: string } | null) =>
    ref?.environmentId === "environment" ? state.cached : null) as never,
  useProject: (ref: { projectId: string } | null) =>
    ref?.projectId === "essay-project" ? ({ title: "Essays" } as never) : null,
}));
vi.mock(import("../../state/environments"), () => ({
  // The click rule reads the client setting, whose module asks for these.
  useEnvironments: (() => []) as never,
  usePrimaryEnvironment: (() => null) as never,
}));
vi.mock(import("../ProjectFavicon"), () => ({
  ProjectFavicon: () => (
    <span role="img" aria-label="Essays project icon">
      P
    </span>
  ),
}));
vi.mock(import("../ThreadChipHoverCard"), () => ({ ThreadChipHoverCard: () => <span /> }));
vi.mock(import("../contextChipParts"), () => ({
  UnresolvedChip: ({ label, copyMarkdown }: { label: string; copyMarkdown?: string }) => (
    <span data-markdown-copy={copyMarkdown}>{label}</span>
  ),
}));
vi.mock(import("../../state/orchestration"), () => ({
  orchestrationEnvironment: { threadLinkMetadata: () => state.reply } as never,
}));

function setup() {
  const reply = Atom.make<
    AsyncResult.AsyncResult<Record<string, { title: string; projectId: ProjectId | null }>, string>
  >(AsyncResult.initial());
  state.reply = reply;
  state.cached = null;
  return { reply, registry: AtomRegistry.make() };
}

it.each([
  { legacy: false, encoded: false },
  { legacy: true, encoded: false },
  { legacy: false, encoded: true },
])(
  "resolves an unloaded thread with its icon and the correct destination, %j",
  async ({ legacy, encoded }) => {
    const { reply, registry } = setup();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const environmentId = EnvironmentId.make("environment");
    const threadId = ThreadId.make(encoded ? "older%2Dthread" : "older-thread");
    await using screen = await render(
      <RegistryContext value={registry}>
        <MarkdownThreadLink
          environmentId={environmentId}
          link={{ environmentId: legacy ? null : environmentId, threadId }}
          label={null}
        />
      </RegistryContext>,
    );
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() => registry.set(reply, AsyncResult.failure(Cause.fail("offline"))));
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() =>
      registry.set(
        reply,
        AsyncResult.success({
          [threadId]: { title: "Older essay", projectId: ProjectId.make("essay-project") },
          ...(encoded
            ? {
                "older-thread": {
                  title: "Decoded essay",
                  projectId: ProjectId.make("essay-project"),
                },
              }
            : {}),
        }),
      ),
    );
    const link = screen.getByRole("link", { name: "Thread, Older essay" });
    await expect.element(link).toBeVisible();
    await expect.element(screen.getByRole("img", { name: "Essays project icon" })).toBeVisible();
    await link.click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe(
        `/environment/${encodeURIComponent(threadId)}`,
      ),
    );
    if (encoded) {
      await act(() =>
        registry.set(
          reply,
          AsyncResult.success({
            "older-thread": { title: "Decoded essay", projectId: ProjectId.make("essay-project") },
          }),
        ),
      );
      const decoded = screen.getByRole("link", { name: "Thread, Decoded essay" });
      await expect.element(decoded).toBeVisible();
      await decoded.click();
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/environment/older-thread"),
      );
    }
    await act(() => registry.set(reply, AsyncResult.success({})));
    await expect
      .element(screen.getByText("Thread no longer available", { exact: true }))
      .toBeVisible();
  },
);

it("names a thread on a machine this client has no connection to, without waiting on it", async () => {
  const { registry } = setup();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext value={registry}>
      <MarkdownThreadLink
        environmentId={EnvironmentId.make("environment")}
        link={{ environmentId: EnvironmentId.make("peer"), threadId: ThreadId.make("peer-thread") }}
        label={null}
      />
    </RegistryContext>,
  );
  await expect
    .element(screen.getByText("Thread on another machine", { exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("link")).not.toBeInTheDocument();
});

it("opens a cached local thread when its lineage is missing", async () => {
  const { registry } = setup();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  state.cached = { id: ThreadId.make("here"), title: "Cached title", projectId: null };
  const environmentId = EnvironmentId.make("environment");
  const link = { environmentId, threadId: ThreadId.make("here") };
  await using screen = await render(
    <RegistryContext value={registry}>
      <MarkdownThreadLink environmentId={environmentId} link={link} label={null} />
    </RegistryContext>,
  );
  const chip = screen.getByRole("link", { name: "Thread, Cached title" });
  await expect.element(chip).toBeVisible();
  await chip.click();
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/environment/here"));
});

it("keeps a thread link label when copying a table", async () => {
  const { registry } = setup();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext value={registry}>
      <table>
        <thead>
          <tr>
            <th>Thread</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <MarkdownThreadLink
                environmentId={EnvironmentId.make("environment")}
                link={{
                  environmentId: EnvironmentId.make("linked-vm"),
                  threadId: ThreadId.make("there"),
                }}
                label="Linked thread"
              />
            </td>
            <td>ready</td>
          </tr>
        </tbody>
      </table>
    </RegistryContext>,
  );
  await expect.element(screen.getByRole("link")).not.toBeInTheDocument();
  const table = screen.container.querySelector("table")!;
  expect(serializeTableElementToCsv(table)).toBe("Thread,Status\nLinked thread,ready");
  expect(serializeTableElementToMarkdown(table)).toBe(
    "| Thread | Status |\n| --- | --- |\n| [Linked thread](t3-thread://v2/linked-vm/there) | ready |",
  );
  expect(serializeTableElementToHtml(table)).toContain(">Linked thread</td>");
});
