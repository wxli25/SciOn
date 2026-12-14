import { expect, it } from "@effect/vitest";
import { OrchestrationMessageContext, ThreadGuestShare } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { releasedGuestAttachmentIds, withoutGuestAttribution } from "./legacyGuestData.ts";

const decodeContext = Schema.decodeSync(OrchestrationMessageContext);
const decodeShare = Schema.decodeUnknownSync(ThreadGuestShare);

it("keeps historical attribution but strips it from a new dispatch", () => {
  const context = decodeContext({
    version: 1,
    guest: { guestMessageId: "old-message", name: "Reader", text: "Question" },
    records: [],
  });
  const result = withoutGuestAttribution({ context });
  expect(result.context).toEqual({ version: 1, records: [] });
  expect(context.guest?.name).toBe("Reader");
});

it("only releases pending attachments when archiving a historical thread", () => {
  const submittedAt = "2026-01-01T00:00:00.000Z";
  const share = decodeShare({
    id: "old-share",
    host: "localhost",
    guestName: "Reader",
    createdAt: submittedAt,
    expiresAt: "2026-01-02T00:00:00.000Z",
    messages: ["sent", "pending", "dismissed"].map((status) => ({
      id: status,
      text: status,
      submittedAt,
      status,
      attachments: [
        { type: "file", id: status, name: "note.txt", mimeType: "text/plain", sizeBytes: 10 },
      ],
    })),
  });
  expect(releasedGuestAttachmentIds(share, share)).toEqual([]);
  expect(releasedGuestAttachmentIds(share, null)).toEqual(["pending"]);
});
