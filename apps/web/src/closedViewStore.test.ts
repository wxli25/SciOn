import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentId,
  INCOGNITO_BROWSER_PROFILE_ID,
  type PreviewSessionSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { type ClosedViewEntry, useClosedViewStore } from "./closedViewStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const refB = scopeThreadRef("env-2" as EnvironmentId, ThreadId.make("thread-A"));
const memory = (threadRef: typeof refA) =>
  ({ kind: "panel-tab", threadRef, surface: { kind: "memory", id: "memory" } }) as const;
const files = (threadRef: typeof refA) =>
  ({ kind: "panel-tab", threadRef, surface: { kind: "files", id: "files" } }) as const;

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
});

const snapshot: PreviewSessionSnapshot = {
  threadId: refA.threadId,
  tabId: "private-tab",
  profileId: INCOGNITO_BROWSER_PROFILE_ID,
  navStatus: { _tag: "Success", url: "https://private.example", title: "Private page" },
  canGoBack: false,
  canGoForward: false,
  updatedAt: "2026-10-06T17:00:00.000Z",
};

describe("closedViewStore", () => {
  it.each([
    { id: "bad", kind: "browser", threadRef: refA, snapshot: {} },
    {
      id: "bad",
      kind: "browser",
      threadRef: refA,
      snapshot: { ...snapshot, profileId: "default", navStatus: null },
    },
    { id: "bad", kind: "panel-tab", surface: { kind: "notes", id: "notes" } },
    { id: "bad", kind: "panel-tab", threadRef: refA },
    { id: "bad", kind: "panel-tab", threadRef: {}, surface: { kind: "notes", id: "notes" } },
    { id: "bad", kind: "panel-tab", threadRef: refA, surface: {} },
    {
      id: "bad",
      kind: "panel-tab",
      threadRef: refA,
      surface: {
        kind: "workflow-run",
        id: "workflow-run:env-1:run",
        environmentId: "env-1",
        runId: "run",
        title: "Old run",
      },
    },
    { id: "bad", kind: "panel-tab", threadRef: refA, surface: { kind: "file", id: "file:x" } },
    {
      id: "bad",
      kind: "panel-tab",
      threadRef: refA,
      surface: { kind: "device", id: "device:x", target: {} },
    },
    {
      id: "bad",
      kind: "panel-tab",
      threadRef: refA,
      surface: { kind: "pull-request", id: "pull-request:x", repository: "owner/repo", number: 1 },
    },
    {
      id: "bad",
      kind: "panel-tab",
      threadRef: refA,
      surface: { kind: "thread", id: "thread:x" },
    },
    {
      id: "bad",
      kind: "panel-tab",
      threadRef: refA,
      surface: { kind: "linked-thread", id: "linked-thread:x", viaEnvironmentId: "env-1" },
    },
  ])("discards incomplete saved views %j while retaining valid history", async (entry) => {
    const id = useClosedViewStore.getState().remember(files(refA));
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: { entries: [entry as ClosedViewEntry, ...useClosedViewStore.getState().entries] },
      version: 1,
    });
    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.persist.hasHydrated()).toBe(true);
    expect(useClosedViewStore.getState().entries).toEqual([{ ...files(refA), id }]);
    expect(() => useClosedViewStore.getState().remember(files(refB))).not.toThrow();
  });

  it("keeps private tabs available in memory without saving their metadata", async () => {
    const store = useClosedViewStore.getState();
    const publicId = store.remember(memory(refA));
    const privateId = store.remember({ kind: "browser", threadRef: refA, snapshot });
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual([
      privateId,
      publicId,
    ]);
    const { storage, name } = useClosedViewStore.persist.getOptions();
    const saved = JSON.stringify(await storage!.getItem(name!));
    expect(saved).not.toContain("private.example");
    expect(saved).not.toContain("Private page");
    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual([publicId]);
  });

  it("ignores retired diff tabs when remembering while keeping supported history", () => {
    const store = useClosedViewStore.getState();
    const id = store.remember(files(refA));
    const before = useClosedViewStore.getState().entries;

    Reflect.apply(store.remember, store, [
      {
        kind: "panel-tab",
        threadRef: refA,
        surface: { kind: "diff", id: "diff" },
      },
    ]);

    expect(useClosedViewStore.getState().entries).toEqual(before);
    expect(useClosedViewStore.getState().entries).toEqual([{ ...files(refA), id }]);
  });

  it("removes private metadata and malformed entries from history saved by earlier versions", async () => {
    const store = useClosedViewStore.getState();
    const sideChatId = store.remember({
      kind: "panel-tab",
      threadRef: refA,
      // Saved before a side chat's tab became a `thread` surface.
      surface: { id: "side-chat:side", kind: "side-chat", threadId: "side" } as never,
    });
    const publicId = store.remember(files(refA));
    const browserId = store.remember({
      kind: "browser",
      threadRef: refA,
      snapshot: {
        ...snapshot,
        tabId: "public-tab",
        profileId: "default",
        navStatus: { _tag: "Success", url: "https://public.example", title: "Public page" },
      },
    });
    store.remember({ kind: "browser", threadRef: refA, snapshot });
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: {
        entries: [
          null,
          {},
          { kind: "browser" },
          { kind: "browser", snapshot: null },
          ...useClosedViewStore.getState().entries,
        ] as ClosedViewEntry[],
      },
      version: 0,
    });
    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.persist.hasHydrated()).toBe(true);
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual([
      browserId,
      publicId,
      sideChatId,
    ]);
    expect(useClosedViewStore.getState().entries.at(-1)).toMatchObject({
      surface: { id: "thread:side", kind: "thread", threadId: "side" },
    });
    const saved = JSON.stringify(await storage!.getItem(name!));
    expect(saved).not.toContain("private.example");
    expect(saved).not.toContain("Private page");
  });

  it("rehydrates version 5 history without closed diff tabs while keeping supported entries in order", async () => {
    const notes = {
      kind: "panel-tab",
      threadRef: refA,
      id: "notes-entry",
      surface: { kind: "notes", id: "notes" },
    };
    const diffEntry = {
      kind: "panel-tab",
      threadRef: refA,
      id: "diff-entry",
      surface: { kind: "diff", id: "diff" },
    };
    const sideChat = {
      kind: "panel-tab",
      threadRef: refA,
      id: "side-chat-entry",
      surface: { kind: "side-chat", id: "side-chat:side", threadId: "side" },
    };
    const file = {
      kind: "panel-tab",
      threadRef: refA,
      id: "file-entry",
      surface: {
        kind: "file",
        id: "file:diff",
        relativePath: "diff",
        revealLine: 3,
        revealRequestId: 5,
      },
    };
    const publicBrowser = {
      kind: "browser",
      threadRef: refA,
      id: "public-browser",
      snapshot: {
        ...snapshot,
        tabId: "public-tab",
        profileId: "default",
        navStatus: { _tag: "Success", url: "https://public.example", title: "Public page" },
      },
    };
    const privateBrowser = {
      kind: "browser",
      threadRef: refA,
      id: "private-browser",
      snapshot,
    };
    const invalid = {
      kind: "panel-tab",
      threadRef: refA,
      id: "invalid-entry",
      surface: { kind: "notes", id: "not-notes" },
    };
    const expected = [
      notes,
      {
        ...sideChat,
        surface: { id: "thread:side", kind: "thread", threadId: "side" },
      },
      file,
      publicBrowser,
    ];
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: {
        entries: [notes, diffEntry, sideChat, file, publicBrowser, privateBrowser, invalid],
      },
      version: 5,
    } as never);

    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.persist.hasHydrated()).toBe(true);
    expect(useClosedViewStore.getState().entries).toEqual(expected);

    const saved = await storage!.getItem(name!);
    expect(saved?.version).toBe(7);
    expect(saved?.state).toEqual({ entries: expected });

    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.getState().entries).toEqual(expected);
  });

  it("rehydrates version 6 history twice without closed diff tabs while preserving supported entries", async () => {
    const notes = {
      kind: "panel-tab",
      threadRef: refA,
      id: "notes-entry",
      surface: { kind: "notes", id: "notes" },
    };
    const diffEntry = {
      kind: "panel-tab",
      threadRef: refA,
      id: "diff-entry",
      surface: { kind: "diff", id: "diff" },
    };
    const file = {
      kind: "panel-tab",
      threadRef: refA,
      id: "file-entry",
      surface: {
        kind: "file",
        id: "file:diff",
        relativePath: "diff",
        revealLine: 3,
        revealRequestId: 5,
      },
    };
    const privateBrowser = {
      kind: "browser",
      threadRef: refA,
      id: "private-browser",
      snapshot,
    };
    const expected = [notes, file];
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: { entries: [notes, diffEntry, file, privateBrowser] },
      version: 6,
    } as never);

    for (let read = 0; read < 2; read++) {
      await useClosedViewStore.persist.rehydrate();
      expect(useClosedViewStore.persist.hasHydrated()).toBe(true);
      expect(useClosedViewStore.getState().entries).toEqual(expected);
      const saved = await storage!.getItem(name!);
      expect(saved?.version).toBe(7);
      expect(saved?.state).toEqual({ entries: expected });
    }
  });
});
