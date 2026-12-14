import type { OrchestrationMessageContext, ThreadGuestShare } from "@t3tools/contracts";

/** Attachments from old, unresolved guest requests are released when their thread is archived. */
export function releasedGuestAttachmentIds(
  before: ThreadGuestShare | null,
  after: ThreadGuestShare | null,
): ReadonlyArray<string> {
  const kept = new Set(
    after !== null && after.id === before?.id
      ? after.messages.flatMap((message) =>
          message.status === "dismissed"
            ? []
            : (message.attachments ?? []).map((attachment) => attachment.id),
        )
      : [],
  );
  return (
    before?.messages
      .filter((message) => message.status === "pending")
      .flatMap((message) => message.attachments ?? []) ?? []
  )
    .map((attachment) => attachment.id)
    .filter((id) => !kept.has(id));
}

/** Incoming clients cannot claim the attribution stored on old guest-authored messages. */
export function withoutGuestAttribution<
  C extends { readonly context?: OrchestrationMessageContext | undefined },
>(command: C): C {
  if (command.context?.guest === undefined) return command;
  const { guest: _guest, ...context } = command.context;
  return { ...command, context };
}
