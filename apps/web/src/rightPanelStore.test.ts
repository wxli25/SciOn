import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useClosedViewStore } from "./closedViewStore";
import {
  hostRightPanel,
  migratePersistedRightPanelState,
  selectActiveRightPanel,
  selectActiveRightPanelSurface,
  selectThreadPanelVisibility,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

async function reloadRightPanelStore() {
  const { storage, name } = useRightPanelStore.persist.getOptions();
  const persisted = await storage!.getItem(name!);
  expect(persisted).not.toBeNull();
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await storage!.setItem(name!, persisted!);
  await useRightPanelStore.persist.rehydrate();
  expect(useRightPanelStore.persist.hasHydrated()).toBe(true);
}

describe("rightPanelStore", () => {
  it("drops saved workflow runs while keeping research and browser tabs", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "workflow-run:env-1:old-run",
          surfaces: [
            {
              id: "workflow-run:env-1:old-run",
              kind: "workflow-run",
              environmentId: "env-1",
              runId: "old-run",
              title: "Old run",
            },
            { id: "notes", kind: "notes" },
            { id: "browser:page", kind: "preview", resourceId: "page" },
          ],
        },
      },
    });
    const panel = migrated.byThreadKey["env-1:thread-A"];
    expect(panel?.surfaces.map((surface) => surface.id)).toEqual(["notes", "browser:page"]);
    expect(panel?.activeSurfaceId).toBe("notes");
  });

  it("drops retired issue and pull request tabs while keeping research tabs", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:issues-panel": {
          isOpen: true,
          activeSurfaceId: "issue:global",
          surfaces: [{ id: "issue:global", kind: "issue" }],
        },
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "issue:env-1:project:github.com:owner/repo:42",
          surfaces: [
            {
              id: "issue:env-1:project:github.com:owner/repo:42",
              kind: "issue",
              environmentId: "env-1",
              projectId: "project",
              tracker: "github",
              host: "github.com",
              scope: "owner/repo",
              key: "42",
            },
            {
              id: "pull-request:project:owner/repo:43",
              kind: "pull-request",
              projectId: "project",
              repository: "owner/repo",
              number: 43,
            },
            { id: "notes", kind: "notes" },
            { id: "pull-requests", kind: "pull-requests" },
          ],
        },
      },
    });

    expect(Object.keys(migrated.byThreadKey)).toEqual(["env-1:thread-A"]);
    expect(migrated.byThreadKey["env-1:thread-A"]?.surfaces.map((surface) => surface.kind)).toEqual(
      ["notes"],
    );
    expect(migrated.byThreadKey["env-1:thread-A"]?.activeSurfaceId).toBe("notes");
  });

  it("drops saved device tabs while retaining research and browser tabs", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "device:local:phone",
          dismissedDeviceSurfaceIds: ["device:local:other"],
          surfaces: [
            { id: "device", kind: "device" },
            {
              id: "device:local:phone",
              kind: "device",
              target: { hostId: "local", deviceId: "phone" },
            },
            { id: "notes", kind: "notes" },
            { id: "browser:page", kind: "preview", resourceId: "page" },
          ],
        },
      },
    });
    const panel = migrated.byThreadKey["env-1:thread-A"];
    expect(panel?.surfaces.map((surface) => surface.id)).toEqual(["notes", "browser:page"]);
    expect(panel?.activeSurfaceId).toBe("notes");
    expect(panel?.isOpen).toBe(true);
  });

  it("opens a hosted side chat's panel actions in its parent's panel until unhosted", () => {
    const store = useRightPanelStore.getState();
    const unhost = hostRightPanel(refB, refA);
    store.openFile(refB, "src/app.ts");
    expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)?.id).toBe(
      "file:src/app.ts",
    );
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refB).surfaces,
    ).toEqual([]);
    unhost();
    store.openFile(refB, "src/app.ts");
    expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refB)?.id).toBe(
      "file:src/app.ts",
    );
  });

  it("records single and bulk tab closes, newest first", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "src/app.ts");
    store.open(refA, "notes");
    store.open(refA, "papers");
    store.open(refA, "memory");
    store.closeSurface(refA, "papers");
    store.closeSurfacesToRight(refA, "notes");
    store.closeOtherSurfaces(refA, "file:src/app.ts");
    expect(
      useClosedViewStore
        .getState()
        .entries.map((entry) => (entry.kind === "panel-tab" ? entry.surface.id : null)),
    ).toEqual(["notes", "memory", "papers"]);
  });

  it.each(["all", "selected"])("reopens the active tab first after closing %s tabs", (mode) => {
    const store = useRightPanelStore.getState();
    store.open(refA, "files");
    store.open(refA, "memory");
    store.open(refA, "notes");
    store.activateSurface(refA, "memory");
    if (mode === "selected") {
      store.openBrowser(refA, "tab-a");
      store.activateSurface(refA, "memory");
      store.closeSurfaces(refA, ["files", "memory", "notes"]);
      expect(
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)?.id,
      ).toBe("browser:tab-a");
    } else {
      store.closeAllSurfaces(refA);
    }

    expect(
      useClosedViewStore
        .getState()
        .entries.map((entry) => entry.kind === "panel-tab" && entry.surface.id),
    ).toEqual(["memory", "notes", "files"]);
  });

  it("does not save an incidental Files replacement when opening an existing file", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "src/app.ts");
    store.open(refA, "files");
    store.openFile(refA, "src/app.ts");

    expect(useClosedViewStore.getState().entries).toEqual([]);
  });

  it("ignores session tabs without browser snapshots and records the empty browser tab", () => {
    const store = useRightPanelStore.getState();
    store.openBrowser(refA, "tab-1");
    store.closeSurface(refA, "browser:tab-1");
    expect(useClosedViewStore.getState().entries).toEqual([]);
    store.openBrowser(refA, null);
    store.closeSurface(refA, "browser:new");
    expect(useClosedViewStore.getState().entries).toMatchObject([
      { kind: "panel-tab", surface: { id: "browser:new", resourceId: null } },
    ]);
  });

  it("records only closed tabs when a panel is hidden", () => {
    const store = useRightPanelStore.getState();
    store.open(refA, "memory");
    store.openFile(refA, "src/app.ts");
    store.closeSurface(refA, "file:src/app.ts");
    store.close(refA);
    expect(useClosedViewStore.getState().entries).toMatchObject([
      { kind: "panel-tab", threadRef: refA, surface: { id: "file:src/app.ts" } },
    ]);
    store.toggleVisibility(refA);
    store.toggle(refA, "memory");
    store.closeSurface(refA, "file:src/app.ts");
    expect(useClosedViewStore.getState().entries).toMatchObject([
      { kind: "panel-tab", threadRef: refA, surface: { id: "file:src/app.ts" } },
    ]);
    expect(useClosedViewStore.getState().entries).toHaveLength(1);
  });

  it.each([
    { choice: "file", choose: () => useRightPanelStore.getState().openFile(refA, "src/app.ts") },
    { choice: "papers", choose: () => useRightPanelStore.getState().open(refA, "papers") },
    { choice: "browser", choose: () => useRightPanelStore.getState().openBrowser(refA, "tab-a") },
    {
      choice: "same tab",
      choose: () => useRightPanelStore.getState().activateSurface(refA, "memory"),
    },
    { choice: "hide", choose: () => useRightPanelStore.getState().close(refA) },
    { choice: "toggle", choose: () => useRightPanelStore.getState().toggle(refA, "memory") },
    { choice: "close all", choose: () => useRightPanelStore.getState().closeAllSurfaces(refA) },
  ])("counts a later $choice choice as a manual user action", ({ choose }) => {
    const store = useRightPanelStore.getState();
    store.open(refA, "memory");
    const revision = store.getUserActionRevision(refA);

    choose();

    expect(store.getUserActionRevision(refA)).toBeGreaterThan(revision);
  });

  it("keeps manual choices scoped to their thread and environment", () => {
    const otherEnvironment = scopeThreadRef("env-2" as EnvironmentId, refA.threadId);
    const store = useRightPanelStore.getState();
    const revisionA = store.getUserActionRevision(refA);
    const revisionB = store.getUserActionRevision(refB);
    const otherEnvironmentRevision = store.getUserActionRevision(otherEnvironment);
    store.openFile(refB, "src/app.ts");
    store.openFile(otherEnvironment, "src/app.ts");

    expect(store.getUserActionRevision(refA)).toBe(revisionA);
    expect(store.getUserActionRevision(refB)).toBeGreaterThan(revisionB);
    expect(store.getUserActionRevision(otherEnvironment)).toBeGreaterThan(otherEnvironmentRevision);
    expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refB)).toBe("file");
    expect(
      selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, otherEnvironment),
    ).toBe("file");
  });

  it("ignores retired diff actions without changing panels or manual choices", () => {
    const store = useRightPanelStore.getState();
    store.open(refA, "notes");
    const before = useRightPanelStore.getState().byThreadKey;
    const revision = store.getUserActionRevision(refA);

    Reflect.apply(store.open, store, [refA, "diff"]);
    Reflect.apply(store.toggle, store, [refA, "diff"]);

    expect(useRightPanelStore.getState().byThreadKey).toBe(before);
    expect(store.getUserActionRevision(refA)).toBe(revision);
  });

  it("saves nothing and notifies nobody for retired diff actions while a normal open still saves", () => {
    const store = useRightPanelStore.getState();
    const { storage } = useRightPanelStore.persist.getOptions();
    const setItem = vi.spyOn(storage!, "setItem");
    const listener = vi.fn();
    const unsubscribe = useRightPanelStore.subscribe(listener);
    try {
      Reflect.apply(store.open, store, [refA, "diff"]);
      Reflect.apply(store.toggle, store, [refA, "diff"]);
      expect(listener).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();

      store.open(refA, "notes");
      expect(listener).toHaveBeenCalledOnce();
      expect(setItem).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
      setItem.mockRestore();
    }
  });

  it("does not treat resource reconciliation as a manual choice", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "src/app.ts");
    const revision = store.getUserActionRevision(refA);
    store.reconcileBrowserSurfaces(refA, ["agent-browser"]);
    store.reconcileFileSurfaces(refA, false);

    expect(store.getUserActionRevision(refA)).toBe(revision);
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).activeSurfaceId,
    ).toBe("browser:agent-browser");
  });

  it("keeps a maximized panel per thread without counting it as a manual choice", () => {
    const store = useRightPanelStore.getState();
    store.open(refA, "preview");
    store.open(refB, "memory");
    const revision = store.getUserActionRevision(refA);
    store.setMaximized(refA, true);
    store.setMaximized(refB, true);
    store.setMaximized(refB, false);

    const { byThreadKey } = useRightPanelStore.getState();
    expect(selectThreadRightPanelState(byThreadKey, refA).maximized).toBe(true);
    expect(selectThreadRightPanelState(byThreadKey, refB).maximized).toBeUndefined();
    expect(store.getUserActionRevision(refA)).toBe(revision);
  });

  it("restores a saved maximized panel during migration", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "browser:new",
          surfaces: [{ id: "browser:new", kind: "preview", resourceId: null }],
          maximized: true,
        },
      },
    });
    expect(selectThreadRightPanelState(migrated.byThreadKey, refA).maximized).toBe(true);
  });

  it("retires a saved proactive diff marker while keeping other tabs, activation, and maximized state", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "notes",
          surfaces: [
            { id: "notes", kind: "notes" },
            { id: "browser:page", kind: "preview", resourceId: "page" },
          ],
          proactiveDiffTurnId: "turn-legacy",
          maximized: true,
        },
      },
    });

    const panel = migrated.byThreadKey["env-1:thread-A"];
    expect(panel).toEqual({
      isOpen: true,
      activeSurfaceId: "notes",
      surfaces: [
        { id: "notes", kind: "notes" },
        { id: "browser:page", kind: "preview", resourceId: "page" },
      ],
      maximized: true,
    });
    expect(panel).not.toHaveProperty("proactiveDiffTurnId");
  });

  it("rehydrates version 19 state without diff tabs while preserving supported panels", async () => {
    const file = {
      id: "file:diff",
      kind: "file",
      relativePath: "diff",
      revealLine: 3,
      revealRequestId: 5,
      folderTrail: "src/diff",
    };
    const notes = { id: "notes", kind: "notes" };
    const browser = { id: "browser:page", kind: "preview", resourceId: "page" };
    const diff = { id: "diff", kind: "diff" };
    const sideChat = { id: "side-chat:side", kind: "side-chat", threadId: "side" };
    const migratedSideChat = { id: "thread:side", kind: "thread", threadId: "side" };
    const { storage, name } = useRightPanelStore.persist.getOptions();
    expect(name).toBe("t3code:right-panel-state:v2");
    await storage!.setItem(name!, {
      state: {
        byThreadKey: {
          "env-1:thread-A": {
            isOpen: true,
            activeSurfaceId: "diff",
            surfaces: [diff, null, file, notes, browser, sideChat],
            proactiveDiffTurnId: "turn-legacy",
            maximized: true,
          },
          "env-1:thread-B": {
            isOpen: true,
            activeSurfaceId: "diff",
            surfaces: [diff],
            proactiveDiffTurnId: "turn-only",
            maximized: true,
          },
          "env-1:thread-C": {
            isOpen: false,
            activeSurfaceId: "notes",
            surfaces: [notes],
            maximized: true,
          },
          "env-1:thread-D": {
            isOpen: true,
            activeSurfaceId: "notes",
            surfaces: [diff, notes],
          },
        },
        threadPanelVisibilityByThreadKey: {
          "env-1:thread-A": { inlineOpen: false, popoverOpen: false },
        },
      },
      version: 19,
    } as never);

    await useRightPanelStore.persist.rehydrate();
    expect(useRightPanelStore.persist.hasHydrated()).toBe(true);
    expect(useRightPanelStore.getState().byThreadKey).toEqual({
      "env-1:thread-A": {
        isOpen: true,
        activeSurfaceId: "file:diff",
        surfaces: [file, notes, browser, migratedSideChat],
        maximized: true,
      },
      "env-1:thread-B": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [],
      },
      "env-1:thread-C": {
        isOpen: false,
        activeSurfaceId: "notes",
        surfaces: [notes],
        maximized: true,
      },
      "env-1:thread-D": {
        isOpen: true,
        activeSurfaceId: "notes",
        surfaces: [notes],
      },
    });
    expect(
      useRightPanelStore.getState().threadPanelVisibilityByThreadKey["env-1:thread-A"],
    ).toEqual({ inlineOpen: false, popoverOpen: false });

    const saved = await storage!.getItem(name!);
    expect(saved?.version).toBe(21);
    expect(JSON.stringify(saved)).not.toContain('"kind":"diff"');
    expect(JSON.stringify(saved)).not.toContain("proactiveDiffTurnId");

    await useRightPanelStore.persist.rehydrate();
    expect(useRightPanelStore.getState().byThreadKey["env-1:thread-A"]).toEqual({
      isOpen: true,
      activeSurfaceId: "file:diff",
      surfaces: [file, notes, browser, migratedSideChat],
      maximized: true,
    });
  });

  it("rehydrates version 20 state twice without diff tabs while preserving supported state", async () => {
    const file = {
      id: "file:diff",
      kind: "file",
      relativePath: "diff",
      revealLine: 3,
      revealRequestId: 5,
      folderTrail: "src/diff",
    };
    const notes = { id: "notes", kind: "notes" };
    const browser = { id: "browser:page", kind: "preview", resourceId: "page" };
    const diff = { id: "diff", kind: "diff" };
    const sideChat = { id: "thread:side", kind: "thread", threadId: "side" };
    const { storage, name } = useRightPanelStore.persist.getOptions();
    expect(name).toBe("t3code:right-panel-state:v2");
    await storage!.setItem(name!, {
      state: {
        byThreadKey: {
          "env-1:thread-A": {
            isOpen: true,
            activeSurfaceId: "diff",
            surfaces: [diff, file, notes, browser, sideChat],
            proactiveDiffTurnId: "turn-legacy",
            maximized: true,
          },
          "env-1:thread-B": {
            isOpen: false,
            activeSurfaceId: "diff",
            surfaces: [diff, file, notes],
            maximized: true,
          },
          "env-1:thread-C": {
            activeSurfaceId: "file:diff",
            surfaces: [diff, file, notes],
          },
          "env-1:thread-D": {
            isOpen: true,
            activeSurfaceId: "notes",
            surfaces: [diff, notes],
          },
        },
        threadPanelVisibilityByThreadKey: {
          "env-1:thread-A": { inlineOpen: false, popoverOpen: false },
        },
      },
      version: 20,
    } as never);
    const expected = {
      "env-1:thread-A": {
        isOpen: true,
        activeSurfaceId: "file:diff",
        surfaces: [file, notes, browser, sideChat],
        maximized: true,
      },
      "env-1:thread-B": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [file, notes],
        maximized: true,
      },
      "env-1:thread-C": {
        isOpen: true,
        activeSurfaceId: "file:diff",
        surfaces: [file, notes],
      },
      "env-1:thread-D": {
        isOpen: true,
        activeSurfaceId: "notes",
        surfaces: [notes],
      },
    };

    for (let read = 0; read < 2; read++) {
      await useRightPanelStore.persist.rehydrate();
      expect(useRightPanelStore.persist.hasHydrated()).toBe(true);
      expect(useRightPanelStore.getState().byThreadKey).toEqual(expected);
      expect(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey["env-1:thread-A"],
      ).toEqual({ inlineOpen: false, popoverOpen: false });
      const saved = await storage!.getItem(name!);
      expect(saved?.version).toBe(21);
      expect(JSON.stringify(saved)).not.toContain('"kind":"diff"');
      expect(JSON.stringify(saved)).not.toContain("proactiveDiffTurnId");
    }
  });

  it("infers legacy open state only from an actual active diff surface", () => {
    const diff = { id: "diff", kind: "diff" };
    const notes = { id: "notes", kind: "notes" };
    const file = {
      id: "file:diff",
      kind: "file",
      relativePath: "diff",
      revealLine: 3,
      revealRequestId: 5,
    };
    const browser = { id: "browser:page", kind: "preview", resourceId: "page" };
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          activeSurfaceId: "diff",
          surfaces: [diff, null, file, notes, browser],
        },
        "env-1:thread-B": {
          isOpen: "false",
          activeSurfaceId: "diff",
          surfaces: [diff, notes],
        },
        "env-1:thread-C": {
          isOpen: false,
          activeSurfaceId: "diff",
          surfaces: [diff, notes],
          maximized: true,
        },
        "env-1:thread-D": {
          activeSurfaceId: "diff",
          surfaces: [diff],
          maximized: true,
        },
        "env-1:thread-E": {
          activeSurfaceId: "diff",
          surfaces: [notes],
        },
        "env-1:thread-F": {
          activeSurfaceId: "diff",
          surfaces: [{ id: "wrong", kind: "diff" }, notes],
        },
        "env-1:thread-G": {
          activeSurfaceId: "unknown",
          surfaces: [diff, notes],
        },
      },
    });
    expect(migrated.byThreadKey).toEqual({
      "env-1:thread-A": {
        isOpen: true,
        activeSurfaceId: "file:diff",
        surfaces: [file, notes, browser],
      },
      "env-1:thread-B": {
        isOpen: true,
        activeSurfaceId: "notes",
        surfaces: [notes],
      },
      "env-1:thread-C": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [notes],
        maximized: true,
      },
      "env-1:thread-D": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [],
      },
      "env-1:thread-E": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [notes],
      },
      "env-1:thread-F": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [notes],
      },
      "env-1:thread-G": {
        isOpen: false,
        activeSurfaceId: null,
        surfaces: [notes],
      },
    });
  });

  it("drops saved linked threads and surfaces it cannot show", () => {
    const linked = {
      id: "linked-thread:stale-id",
      kind: "linked-thread",
      viaEnvironmentId: "env-1",
      environmentId: "env-b",
      threadId: "there",
      label: "fs-17",
    };
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "linked-thread:stale-id",
          surfaces: [
            linked,
            { ...linked, id: "linked-thread:no-thread", threadId: undefined },
            { id: "hologram:1", kind: "hologram" },
            null,
            { id: "notes", kind: "notes" },
          ],
        },
      },
    });
    expect(selectThreadRightPanelState(migrated.byThreadKey, refA)).toEqual({
      isOpen: true,
      // The saved id no longer names a surface, so the first one left is shown.
      activeSurfaceId: "notes",
      surfaces: [{ id: "notes", kind: "notes" }],
    });
  });

  it("opens a side chat or subagent once per thread, and never the panel's own thread", () => {
    const store = useRightPanelStore.getState();
    const child = ThreadId.make("child");
    store.openThread(refA, child);
    store.open(refA, "memory");
    store.openThread(refA, child);
    store.openThread(refA, refA.threadId);
    const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    expect(panel.surfaces.map((surface) => surface.id)).toEqual(["thread:child", "memory"]);
    expect(panel.activeSurfaceId).toBe("thread:child");
  });

  it("keeps side chat tabs saved before they became thread surfaces", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "side-chat:side",
          surfaces: [
            { id: "notes", kind: "notes" },
            { id: "side-chat:side", kind: "side-chat", threadId: "side" },
            { id: "side-chat:gone", kind: "side-chat" },
            { id: "thread:stale", kind: "thread", threadId: "sub" },
          ],
        },
      },
    });
    expect(selectThreadRightPanelState(migrated.byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "thread:side",
      surfaces: [
        { id: "notes", kind: "notes" },
        { id: "thread:side", kind: "thread", threadId: "side" },
        { id: "thread:sub", kind: "thread", threadId: "sub" },
      ],
    });
  });

  it("drops saved terminal tabs during migration while keeping the other tabs", () => {
    const terminal = {
      id: "file:src/app.ts",
      kind: "terminal",
      resourceId: "term-1",
      terminalIds: ["term-1"],
      activeTerminalId: "term-1",
    };
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:thread-A": {
            isOpen: true,
            activeSurfaceId: "file:src/app.ts",
            surfaces: [{ id: "browser:tab-a", kind: "preview", resourceId: "tab-a" }, terminal],
          },
        },
      }),
    ).toEqual({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: true,
          activeSurfaceId: "browser:tab-a",
          surfaces: [{ id: "browser:tab-a", kind: "preview", resourceId: "tab-a" }],
        },
      },
      threadPanelVisibilityByThreadKey: {},
    });
  });

  it("drops the legacy singleton terminal surface during migration", () => {
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:thread-A": {
            activeSurfaceId: "terminal",
            surfaces: [
              { id: "browser:tab-a", kind: "preview", resourceId: "tab-a" },
              { id: "terminal", kind: "terminal" },
            ],
          },
        },
      }),
    ).toEqual({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: false,
          activeSurfaceId: null,
          surfaces: [{ id: "browser:tab-a", kind: "preview", resourceId: "tab-a" }],
        },
      },
      threadPanelVisibilityByThreadKey: {},
    });
  });

  it("closes a legacy panel when its only tab was a pull request", () => {
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:thread-A": {
            isOpen: true,
            activeSurfaceId: "pull-request",
            surfaces: [
              {
                id: "pull-request",
                kind: "pull-request",
                projectId: "project-a",
                repository: "pingdotgg/t3code",
                number: 4909,
              },
            ],
          },
        },
      }),
    ).toEqual({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: false,
          activeSurfaceId: null,
          surfaces: [],
        },
      },
      threadPanelVisibilityByThreadKey: {},
    });
  });

  it("drops both global and per-thread pull request tabs on restart", () => {
    const id = "pull-request:project-a:pingdotgg%2Ft3code:4909";
    const panelState = {
      isOpen: true,
      activeSurfaceId: id,
      surfaces: [
        {
          id,
          kind: "pull-request" as const,
          projectId: "project-a",
          repository: "pingdotgg/t3code",
          number: 4909,
        },
      ],
    };
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:pull-requests-panel": panelState,
          "env-1:thread-A": panelState,
        },
      }),
    ).toEqual({
      byThreadKey: { "env-1:thread-A": { isOpen: false, activeSurfaceId: null, surfaces: [] } },
      threadPanelVisibilityByThreadKey: {},
    });
  });

  it.each([
    { kind: "plan", isOpen: true },
    { kind: "agents", isOpen: true },
    { kind: "agents", isOpen: false },
  ])("drops $kind with isOpen=$isOpen and falls back", ({ kind, isOpen }) => {
    expect(
      migratePersistedRightPanelState({
        byThreadKey: {
          "env-1:thread-A": {
            isOpen,
            activeSurfaceId: kind,
            surfaces: [{ id: kind, kind }],
          },
          "env-1:thread-B": {
            isOpen,
            activeSurfaceId: kind,
            surfaces: [
              { id: kind, kind },
              { id: "notes", kind: "notes" },
            ],
          },
        },
      }),
    ).toEqual({
      byThreadKey: {
        "env-1:thread-A": {
          isOpen: false,
          activeSurfaceId: null,
          surfaces: [],
        },
        "env-1:thread-B": {
          isOpen,
          activeSurfaceId: "notes",
          surfaces: [{ id: "notes", kind: "notes" }],
        },
      },
      threadPanelVisibilityByThreadKey: {},
    });
  });

  it("persists inline preference without restoring an open popover", () => {
    expect(
      migratePersistedRightPanelState({
        threadPanelVisibilityByThreadKey: {
          "env-1:thread-A": { inlineOpen: false, popoverOpen: true },
          "env-1:thread-B": { inlineOpen: true, popoverOpen: true },
        },
      }),
    ).toEqual({
      byThreadKey: {},
      threadPanelVisibilityByThreadKey: {
        "env-1:thread-A": { inlineOpen: false, popoverOpen: false },
      },
    });
  });

  it("closes the popover atomically when the real right panel opens", () => {
    useRightPanelStore.getState().setThreadPanelOpen(refA, "popover", true);
    useRightPanelStore.getState().open(refA, "memory");

    expect(
      selectThreadPanelVisibility(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        refA,
      ),
    ).toEqual({ inlineOpen: true, popoverOpen: false });
  });

  it("keeps an open popover visible by promoting it to inline when the real panel closes", () => {
    const store = useRightPanelStore.getState();
    store.open(refA, "memory");
    store.setThreadPanelOpen(refA, "inline", false);
    store.setThreadPanelOpen(refA, "popover", true);
    store.close(refA);

    expect(
      selectThreadPanelVisibility(
        useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
        refA,
      ),
    ).toEqual({ inlineOpen: true, popoverOpen: true });
  });

  it("opens workspace-root links as the singleton files explorer", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "README.md");
    store.openFile(refA, ".");
    store.openFile(refA, ".");
    const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    expect(state.activeSurfaceId).toBe("files");
    expect(state.surfaces.map((surface) => surface.id)).toEqual(["file:README.md", "files"]);
    store.closeSurface(refA, "files");
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).activeSurfaceId,
    ).toBe("file:README.md");
    store.openFile(refA, ".");
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).activeSurfaceId,
    ).toBe("files");
  });

  it("walks a folder browser up and back down in one tab", () => {
    const store = useRightPanelStore.getState();
    const state = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    store.openFile(refA, "README.md");
    store.openFile(refA, "apps/web/src");

    store.navigateFolder(refA, "file:apps/web/src", "apps", "apps/web/src");
    expect(state().activeSurfaceId).toBe("file:apps");
    expect(state().surfaces).toEqual([
      expect.objectContaining({ id: "file:README.md" }),
      expect.objectContaining({
        id: "file:apps",
        relativePath: "apps",
        folderTrail: "apps/web/src",
      }),
    ]);

    store.navigateFolder(refA, "file:apps", "", "apps/web/src");
    expect(state().surfaces.map((surface) => surface.id)).toEqual(["file:README.md", "files"]);
    expect(state().surfaces[1]).toEqual({
      id: "files",
      kind: "files",
      folderTrail: "apps/web/src",
    });

    store.navigateFolder(refA, "files", "apps/web/src", "apps/web/src");
    expect(state().activeSurfaceId).toBe("file:apps/web/src");
    expect(state().surfaces[1]).toEqual({
      id: "file:apps/web/src",
      kind: "file",
      relativePath: "apps/web/src",
      revealLine: null,
      revealRequestId: 1,
    });
  });

  it("switches to a tab that already shows the folder instead of replacing it", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "apps");
    store.openFile(refA, "apps/web/src", 12);

    store.navigateFolder(refA, "file:apps/web/src", "apps", "apps/web/src");
    const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    expect(state.activeSurfaceId).toBe("file:apps");
    expect(state.surfaces).toEqual([
      {
        id: "file:apps",
        kind: "file",
        relativePath: "apps",
        revealLine: null,
        revealRequestId: expect.any(Number),
      },
    ]);
  });

  it("keeps a file's tab when walking up from it, and comes back to it", () => {
    const store = useRightPanelStore.getState();
    const state = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    store.openFile(refA, "src/app.ts", 40);
    const file = state().surfaces[0];

    store.navigateFolder(refA, "file:src/app.ts", "src", "src/app.ts", true);
    expect(state().activeSurfaceId).toBe("file:src");
    expect(state().surfaces).toEqual([
      file,
      expect.objectContaining({ id: "file:src", folderTrail: "src/app.ts" }),
    ]);

    store.navigateFolder(refA, "file:src", "src/app.ts", "src/app.ts");
    expect(state().activeSurfaceId).toBe("file:src/app.ts");
    expect(state().surfaces).toEqual([file]);
  });

  // regression: #15045 breadcrumb navigation from a closed tab must not resurrect it
  it("ignores navigation from a tab that was closed", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "apps");
    const before = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
    store.navigateFolder(refA, "file:gone", "", "gone");
    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toBe(
      before,
    );
  });

  it("replaces the standalone explorer with peer file surfaces", () => {
    useRightPanelStore.getState().open(refA, "files");
    useRightPanelStore.getState().openFile(refA, "src/index.ts");
    useRightPanelStore.getState().openFile(refA, "src/index.ts");
    useRightPanelStore.getState().openFile(refA, "README.md");

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "file:README.md",
      surfaces: [
        {
          id: "file:src/index.ts",
          kind: "file",
          relativePath: "src/index.ts",
          revealLine: null,
          revealRequestId: expect.any(Number),
        },
        {
          id: "file:README.md",
          kind: "file",
          relativePath: "README.md",
          revealLine: null,
          revealRequestId: expect.any(Number),
        },
      ],
    });
  });

  it.each([
    ["generated\\", "generated"],
    ["notes/meeting ", "notes/meeting"],
    [" notes/meeting", "notes/meeting"],
  ])("keeps %j and %j in separate file tabs", (firstPath, secondPath) => {
    useRightPanelStore.getState().openFile(refA, firstPath);
    useRightPanelStore.getState().openFile(refA, secondPath);

    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).surfaces,
    ).toMatchObject([
      { id: `file:${firstPath}`, relativePath: firstPath },
      { id: `file:${secondPath}`, relativePath: secondPath },
    ]);
  });

  it("keeps attachment and workspace file ids disjoint", () => {
    useRightPanelStore.getState().openFile(refA, "attachment:shared-id");
    useRightPanelStore.getState().openAttachment(refA, {
      type: "file",
      id: "shared-id",
      name: "report.pdf",
      mimeType: "application/pdf",
      sizeBytes: 42,
    });

    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).surfaces.map(
        (surface) => surface.id,
      ),
    ).toEqual(["file:attachment:shared-id", "attachment:shared-id"]);
  });

  it.each(["none", "next"])(
    "assigns a fresh line request after closing a file tab (persisted ID: %s)",
    async (persisted) => {
      const store = useRightPanelStore.getState();
      const requestId = () => {
        const surface = selectActiveRightPanelSurface(
          useRightPanelStore.getState().byThreadKey,
          refA,
        );
        if (surface?.kind !== "file") return expect.unreachable();
        return surface.revealRequestId;
      };
      if (persisted !== "none") {
        store.openFile(refA, "seed.log", 42);
        const persistedId = requestId() + 1;
        useRightPanelStore.setState({
          byThreadKey: {
            [scopedThreadKey(refA)]: {
              isOpen: true,
              activeSurfaceId: "file:app.log",
              surfaces: [
                {
                  id: "file:app.log",
                  kind: "file",
                  relativePath: "app.log",
                  revealLine: 42,
                  revealRequestId: persistedId,
                },
              ],
            },
          },
        });
        await reloadRightPanelStore();
      } else {
        store.openFile(refA, "app.log", 42);
      }
      const first = requestId();
      store.closeSurface(refA, "file:app.log");

      store.openFile(refA, "app.log", 42);
      const reopened = requestId();
      expect(reopened).not.toBe(first);
    },
  );

  it("updates line reveal requests when reopening a file surface", () => {
    useRightPanelStore.getState().openFile(refA, "src/index.ts", 42);
    const requestId = () => {
      const surface = selectActiveRightPanelSurface(
        useRightPanelStore.getState().byThreadKey,
        refA,
      );
      if (surface?.kind !== "file") return expect.unreachable();
      return surface.revealRequestId;
    };
    const first = requestId();
    useRightPanelStore.getState().openFile(refA, "src/index.ts", 87);
    expect(requestId()).toBeGreaterThan(first);

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "file:src/index.ts",
      surfaces: [
        {
          id: "file:src/index.ts",
          kind: "file",
          relativePath: "src/index.ts",
          revealLine: 87,
          revealRequestId: expect.any(Number),
        },
      ],
    });

    useRightPanelStore.getState().openFile(refA, "src/index.ts");

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "file:src/index.ts",
      surfaces: [
        {
          id: "file:src/index.ts",
          kind: "file",
          relativePath: "src/index.ts",
          revealLine: null,
          revealRequestId: expect.any(Number),
        },
      ],
    });
  });

  it("removes persisted file surfaces when their workspace no longer exists", () => {
    useRightPanelStore.getState().openFile(refA, "src/index.ts");
    useRightPanelStore.getState().openBrowser(refA, "tab-a");
    useRightPanelStore.getState().openFile(refA, "README.md");

    useRightPanelStore.getState().reconcileFileSurfaces(refA, false);

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "browser:tab-a",
      surfaces: [{ id: "browser:tab-a", kind: "preview", resourceId: "tab-a" }],
    });

    useRightPanelStore.getState().openFile(refB, "conductor.json");
    useRightPanelStore.getState().reconcileFileSurfaces(refB, false);
    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refB)).toEqual({
      isOpen: false,
      activeSurfaceId: null,
      surfaces: [],
    });
  });

  it("keeps attachment previews when their workspace is unavailable", () => {
    const attachment = {
      type: "file" as const,
      id: "thread-A-attachment-pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      sizeBytes: 42,
    };
    useRightPanelStore.getState().openFile(refA, "README.md");
    useRightPanelStore.getState().openAttachment(refA, attachment);

    useRightPanelStore.getState().reconcileFileSurfaces(refA, false);

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "attachment:thread-A-attachment-pdf",
      surfaces: [
        {
          id: "attachment:thread-A-attachment-pdf",
          kind: "file",
          relativePath: "report.pdf",
          revealLine: null,
          revealRequestId: 0,
          attachment,
        },
      ],
    });
  });

  it("closing the active surface activates a neighboring surface", () => {
    useRightPanelStore.getState().openBrowser(refA, "tab-a");
    useRightPanelStore.getState().openFile(refA, "src/index.ts");
    useRightPanelStore.getState().closeSurface(refA, "file:src/index.ts");

    expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)?.id).toBe(
      "browser:tab-a",
    );
  });

  it("closing surfaces to the right activates the selected surface when active was removed", () => {
    useRightPanelStore.getState().openBrowser(refA, "tab-a");
    useRightPanelStore.getState().openFile(refA, "src/index.ts");

    useRightPanelStore.getState().closeSurfacesToRight(refA, "browser:tab-a");

    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: true,
      activeSurfaceId: "browser:tab-a",
      surfaces: [{ id: "browser:tab-a", kind: "preview", resourceId: "tab-a" }],
    });
  });

  it("does not replace a stale surface with a hidden tab, but preserves explicit opens", () => {
    const store = useRightPanelStore.getState();
    store.openBrowser(refA, "stale-tab");
    store.reconcileBrowserSurfaces(refA, ["hidden-tab"], new Set(["hidden-tab"]));
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA),
    ).toMatchObject({
      activeSurfaceId: null,
      surfaces: [],
    });

    store.openBrowser(refA, "hidden-tab");
    store.reconcileBrowserSurfaces(
      refA,
      ["hidden-tab", "other-tab"],
      new Set(["hidden-tab", "other-tab"]),
    );
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA),
    ).toMatchObject({
      isOpen: true,
      activeSurfaceId: "browser:hidden-tab",
      surfaces: [{ id: "browser:hidden-tab", kind: "preview", resourceId: "hidden-tab" }],
    });
  });

  it("hides the panel when browser reconciliation removes its last session tab", () => {
    const store = useRightPanelStore.getState();
    store.openBrowser(refA, "tab-a");
    store.reconcileBrowserSurfaces(refA, []);
    expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      isOpen: false,
      activeSurfaceId: null,
      surfaces: [],
    });

    store.openBrowser(refA, "tab-b");
    store.open(refA, "memory");
    store.reconcileBrowserSurfaces(refA, []);
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA),
    ).toMatchObject({ isOpen: true, activeSurfaceId: "memory" });
  });

  it("moves a surface to a new index and keeps it there through browser reconciliation", () => {
    const store = useRightPanelStore.getState();
    store.openFile(refA, "src/app.ts");
    store.openBrowser(refA, "tab-a");
    store.open(refA, "memory");
    const revision = store.getUserActionRevision(refA);
    const surfaceIds = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA).surfaces.map(
        (surface) => surface.id,
      );

    store.moveSurface(refA, "browser:tab-a", 0);
    expect(surfaceIds()).toEqual(["browser:tab-a", "file:src/app.ts", "memory"]);
    store.moveSurface(refA, "browser:tab-a", 2);
    expect(surfaceIds()).toEqual(["file:src/app.ts", "memory", "browser:tab-a"]);
    store.moveSurface(refA, "browser:tab-a", 0);

    store.reconcileBrowserSurfaces(refA, ["tab-a", "tab-b"]);
    expect(surfaceIds()).toEqual(["browser:tab-a", "file:src/app.ts", "memory", "browser:tab-b"]);
    store.moveSurfaces(refA, ["file:src/app.ts", "memory"], "browser:tab-b");
    expect(surfaceIds()).toEqual(["browser:tab-a", "browser:tab-b", "file:src/app.ts", "memory"]);
    store.moveSurfaces(refA, ["file:src/app.ts", "memory"], "browser:tab-a");
    expect(surfaceIds()).toEqual(["file:src/app.ts", "memory", "browser:tab-a", "browser:tab-b"]);
    expect(store.getUserActionRevision(refA)).toBe(revision);
  });
});
