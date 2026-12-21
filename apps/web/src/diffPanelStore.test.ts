import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  type DiffPanelSelection,
  resolveToolCallDiffTarget,
  selectThreadBranchBaseRef,
  selectThreadDiffPanelSelection,
  useDiffPanelSessionStore,
  useDiffPanelStore,
} from "./diffPanelStore";

describe("diffPanelStore", () => {
  beforeEach(() => {
    useDiffPanelStore.setState({
      byThreadKey: {},
      branchBaseRefByThreadKey: {},
    });
    useDiffPanelSessionStore.setState({ collapsedFileKeysByScopeKey: {} });
  });

  it("keeps a tool call selection independent of checkpoints and allows returning to Git changes", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const target = {
      threadId: ThreadId.make("child"),
      itemId: TurnItemId.make("edit"),
      revision: "1",
    };
    const store = useDiffPanelStore.getState();
    store.selectToolCall(ref, target);
    store.reconcileTurnSelection(ref, []);
    expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toEqual({
      kind: "tool-call",
      ...target,
    });
    store.selectGitScope(ref, "branch");
    expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toEqual({
      kind: "branch",
      baseRef: null,
    });
  });

  it("keeps Unicode whitespace at the edges of a picked base branch", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const store = useDiffPanelStore.getState();
    store.selectBranchBaseRef(ref, "feat\u00a0");
    expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toEqual({
      kind: "branch",
      baseRef: "feat\u00a0",
    });
    store.selectBranchBaseRef(ref, " \t");
    expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toEqual({
      kind: "branch",
      baseRef: null,
    });
  });

  it("refreshes a live tool-call target when its source item completes", () => {
    const target = {
      threadId: ThreadId.make("child"),
      itemId: TurnItemId.make("edit"),
      revision: "live",
    };
    const now = DateTime.makeUnsafe("2026-10-28T00:00:00Z");
    const row = {
      position: 0,
      visibility: "local" as const,
      sourceThreadId: target.threadId,
      sourceItemId: target.itemId,
      item: {
        id: target.itemId,
        threadId: target.threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running" as const,
        title: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "file_change" as const,
        fileName: "a.ts",
      },
    };
    expect(resolveToolCallDiffTarget(target, [row])).toBe(target);
    const completed = {
      ...row,
      item: { ...row.item, status: "completed" as const, completedAt: now },
    };
    expect(resolveToolCallDiffTarget(target, [completed])).toEqual({
      ...target,
      revision: DateTime.formatIso(now),
    });
    expect(
      resolveToolCallDiffTarget(target, [{ ...completed, sourceThreadId: ThreadId.make("other") }]),
    ).toBe(target);
    expect(resolveToolCallDiffTarget(target, [])).toBe(target);
  });

  it("retains fold choices when a panel consumer returns with fresh defaults", () => {
    const scopeKey = "environment-1:thread-1:branch";
    const defaults = new Set(["src/app.ts", "src/index.ts"]);
    useDiffPanelSessionStore.getState().updateCollapsedFileKeys(scopeKey, defaults, (current) => {
      const next = new Set(current);
      next.delete("src/app.ts");
      return next;
    });

    expect(useDiffPanelSessionStore.getState().collapsedFileKeysByScopeKey[scopeKey]).toEqual(
      new Set(["src/index.ts"]),
    );

    useDiffPanelSessionStore.getState().updateCollapsedFileKeys(scopeKey, new Set(), (current) => {
      const next = new Set(current);
      next.delete("src/index.ts");
      return next;
    });
    expect(useDiffPanelSessionStore.getState().collapsedFileKeysByScopeKey[scopeKey]).toEqual(
      new Set(),
    );

    useDiffPanelSessionStore
      .getState()
      .updateCollapsedFileKeys(scopeKey, defaults, (current) => current);
    expect(useDiffPanelSessionStore.getState().collapsedFileKeysByScopeKey[scopeKey]).toEqual(
      new Set(),
    );
    expect(defaults).toEqual(new Set(["src/app.ts", "src/index.ts"]));
  });

  it("keeps the repository filter across turns and drops it for a requested file", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const selection = () => useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)];
    const store = useDiffPanelStore.getState();
    store.selectTurnRepository(ref, RunId.make("run-1"), "/work/api");
    store.selectTurn(ref, RunId.make("run-2"));
    expect(selection()).toMatchObject({ turnId: "run-2", repository: "/work/api" });
    store.selectTurn(ref, RunId.make("run-2"), "web/src/index.ts");
    expect(selection()).toEqual({
      kind: "turn",
      turnId: "run-2",
      filePath: "web/src/index.ts",
      revealRequestId: 2,
    });
    store.selectTurnRepository(ref, RunId.make("run-2"), "/work/api");
    store.selectTurnRepository(ref, RunId.make("run-2"), null);
    expect(selection()).not.toHaveProperty("repository");
  });

  it("reads a retired commit selection as its branch range and leaves the saved record alone", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const key = scopedThreadKey(ref);
    const saved: DiffPanelSelection = { kind: "commit", sha: "1a2b3c4d5e6f7890", baseRef: "main" };
    useDiffPanelStore.setState({
      byThreadKey: { [key]: saved },
      branchBaseRefByThreadKey: { [key]: "main" },
    });
    const selection = () =>
      selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, ref);

    // The SHA is never read as a branch, and the base ref it was opened from stays.
    const shown = selection();
    expect(shown).toEqual({ kind: "branch", baseRef: "main" });
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe("main");
    // A store selector hands React one object until the saved record is replaced.
    expect(selection()).toBe(shown);
    // Reading wrote nothing back, and there is no way left to pick a single commit.
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey[key]).toBe("main");
    expect("selectCommit" in useDiffPanelStore.getState()).toBe(false);
    // Saved state is still read as it was written: no new version to migrate or drop it.
    expect(useDiffPanelStore.persist.getOptions().version).toBe(2);
    expect(useDiffPanelStore.persist.getOptions().migrate).toBeUndefined();
  });

  it("keeps a retired commit selection's absent base ref when moving on to Git changes", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const key = scopedThreadKey(ref);
    const saved: DiffPanelSelection = { kind: "commit", sha: "1a2b3c4d5e6f7890", baseRef: null };
    useDiffPanelStore.setState({
      byThreadKey: { [key]: saved },
      branchBaseRefByThreadKey: { [key]: "feature" },
    });
    const selection = () =>
      selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, ref);

    // The record's own base ref wins over the remembered one, absent or not.
    expect(selection()).toEqual({ kind: "branch", baseRef: null });
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe(null);
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);

    // Picking Git changes then saves a plain branch selection on the same baseline.
    useDiffPanelStore.getState().selectGitScope(ref, "branch");
    expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({
      kind: "branch",
      baseRef: null,
    });
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey[key]).toBe(null);
    expect(selection()).toEqual({ kind: "branch", baseRef: null });
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe(null);
  });
});
