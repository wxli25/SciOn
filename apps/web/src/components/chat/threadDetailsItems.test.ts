import { describe, expect, it } from "vite-plus/test";

import {
  moveThreadDetailsBlock,
  OFFERED_THREAD_DETAILS_ITEMS,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

const usage = THREAD_DETAILS_ITEMS.find((item) => item.id === "usage")!;
const tasks = THREAD_DETAILS_ITEMS.find((item) => item.id === "tasks")!;

describe("thread details items", () => {
  it.each([
    { legacy: false, items: {}, usage: false, context: false },
    { legacy: true, items: {}, usage: true, context: true },
    { legacy: true, items: { usage: false }, usage: false, context: true },
    { legacy: false, items: { usage: true, retired: false }, usage: true, context: false },
  ])("resolves Usage and Context from overrides and the retired Labs flag: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: row.items,
      threadDetailsUsageEnabled: row.legacy,
    });
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.context).toBe(row.context);
    expect(visibility).not.toHaveProperty("servers");
  });

  it("keeps the items of switched-off features hidden, whatever was saved", () => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: {
        environment: true,
        scripts: true,
        branch: true,
        gitActions: true,
        changes: true,
        servers: true,
      },
      threadDetailsUsageEnabled: false,
    });
    expect(visibility).toMatchObject({
      environment: false,

      branch: false,
      gitActions: false,
      changes: false,
    });
    expect(visibility).not.toHaveProperty("servers");
    expect(OFFERED_THREAD_DETAILS_ITEMS.map((item) => item.id)).toEqual([
      "openIn",
      "automations",
      "lineage",
      "sideChats",
      "tasks",
      "usage",
      "context",
      "machineLoad",
    ]);
  });

  it("stores only choices that differ from the default", () => {
    const legacyOn = { threadDetailsItems: {}, threadDetailsUsageEnabled: true };
    expect(setThreadDetailsItem(legacyOn, usage, false)).toEqual({ usage: false });
    expect(setThreadDetailsItem(legacyOn, usage, true)).toEqual({});

    const hidden = { threadDetailsItems: { tasks: false }, threadDetailsUsageEnabled: false };
    expect(setThreadDetailsItem(hidden, tasks, true)).toEqual({ tasks: true });
    expect(setThreadDetailsItem(hidden, tasks, false)).toEqual({});
  });

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: [
          "relationships",
          "retired",
          "scripts",
          "environment",
          "branch",
          "relationships",
        ],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "context",
      "machineLoad",
      "environment",
      "openIn",
      "branch",
      "git",
      "repositories",
      "automations",
    ]);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "openIn").slice(0, 2)).toEqual([
      "openIn",
      "environment",
    ]);
  });
});
