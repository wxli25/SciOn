import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  type DiffPanelSelection,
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

  // A build before the panel's tool call view was retired saved tool call selections.
  it.each([
    { remembered: "no base ref", baseRef: null },
    { remembered: "a base ref", baseRef: "main" },
  ])(
    "reads a retired tool call selection as the default with $remembered and leaves the saved record alone",
    ({ baseRef }) => {
      const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
      const key = scopedThreadKey(ref);
      const saved: DiffPanelSelection = {
        kind: "tool-call",
        threadId: ThreadId.make("child"),
        itemId: TurnItemId.make("edit"),
        revision: "1",
      };
      const branchBaseRefByThreadKey: Record<string, string | null> =
        baseRef === null ? {} : { [key]: baseRef };
      useDiffPanelStore.setState({ byThreadKey: { [key]: saved }, branchBaseRefByThreadKey });
      const selection = () =>
        selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, ref);

      // Its diff is no longer read: the thread shows Git changes against the automatic base,
      // whatever base ref it remembers.
      expect(selection()).toEqual({ kind: "branch", baseRef: null });
      // A store selector hands React one object until the saved record is replaced.
      expect(selection()).toBe(selection());
      // Reading wrote nothing back, and there is no way left to pick a tool call.
      expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
      expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toBe(branchBaseRefByThreadKey);
      expect("selectToolCall" in useDiffPanelStore.getState()).toBe(false);
      // Saved state is still read as it was written: no new version to migrate or drop it.
      expect(useDiffPanelStore.persist.getOptions().version).toBe(2);
      expect(useDiffPanelStore.persist.getOptions().migrate).toBeUndefined();

      // The base ref stays remembered on its own, for the Git scope picked next.
      expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe(baseRef);
      expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
      useDiffPanelStore.getState().selectGitScope(ref, "branch");
      expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({
        kind: "branch",
        baseRef,
      });
    },
  );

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

  // A build before the panel's turn menu was retired saved turn selections.
  it("reads a retired turn selection as it was saved, as one object, and keeps the base ref apart", () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
    const key = scopedThreadKey(ref);
    // Git reports paths with their edge whitespace; the record keeps them.
    const saved: DiffPanelSelection = {
      kind: "turn",
      turnId: RunId.make("run-1"),
      filePath: "src/trailing.ts ",
      revealRequestId: 2,
      repository: "/work/api",
    };
    const branchBaseRefByThreadKey: Record<string, string | null> = { [key]: "main" };
    useDiffPanelStore.setState({ byThreadKey: { [key]: saved }, branchBaseRefByThreadKey });
    const selection = () =>
      selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, ref);

    // Nothing picks a turn, narrows it to a repository, or rewrites one whose run is gone.
    expect("selectTurn" in useDiffPanelStore.getState()).toBe(false);
    expect("selectTurnRepository" in useDiffPanelStore.getState()).toBe(false);
    expect("reconcileTurnSelection" in useDiffPanelStore.getState()).toBe(false);
    // The turn reads as it was saved, the filter included.
    const shown = selection();
    expect(shown).toEqual(saved);
    // A store selector hands React one object until the saved record is replaced.
    expect(selection()).toBe(shown);
    // Reading wrote nothing back.
    expect(useDiffPanelStore.getState().byThreadKey[key]).toBe(saved);
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toBe(branchBaseRefByThreadKey);
    // Saved state is still read as it was written: no new version to migrate or drop it.
    expect(useDiffPanelStore.persist.getOptions().version).toBe(2);
    expect(useDiffPanelStore.persist.getOptions().migrate).toBeUndefined();

    // The base ref stays remembered on its own, for the Git scopes picked next.
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe("main");
    const store = useDiffPanelStore.getState();
    store.selectGitScope(ref, "unstaged");
    expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({ kind: "unstaged" });
    expect(useDiffPanelStore.getState().branchBaseRefByThreadKey).toBe(branchBaseRefByThreadKey);
    expect(selectThreadBranchBaseRef(useDiffPanelStore.getState(), ref)).toBe("main");
    store.selectGitScope(ref, "branch");
    expect(useDiffPanelStore.getState().byThreadKey[key]).toEqual({
      kind: "branch",
      baseRef: "main",
    });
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
