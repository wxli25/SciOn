import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export type HandoffRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "handoff_request" }
>;

/** How an old thread-move request reads now that moving threads is no longer offered. */
export interface HandoffRequestDisplay {
  readonly accepted: boolean;
  readonly label: string;
}

export function handoffRequestDisplay(
  item: Pick<HandoffRequestItem, "handoffStatus" | "acceptedLabel">,
  resolve: MFunctionType = mFallback,
): HandoffRequestDisplay {
  switch (item.handoffStatus) {
    case "pending":
    case "cancelled":
      return { accepted: false, label: resolve(msg("Closed")) };
    case "accepted":
      return {
        accepted: true,
        label:
          item.acceptedLabel === undefined
            ? resolve(msg("Accepted"))
            : resolve(msg("Accepted for {machine}", { machine: item.acceptedLabel })),
      };
    case "declined":
      return { accepted: false, label: resolve(msg("Declined")) };
  }
}
