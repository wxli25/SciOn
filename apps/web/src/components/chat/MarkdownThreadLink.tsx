import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  formatThreadLink,
  threadLinkCandidates,
  type ThreadLink,
} from "@t3tools/shared/threadLinks";
import { unknownThreadLinkLabel } from "@t3tools/shared/threadLinksCopy";

import { useThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { UnresolvedChip } from "../contextChipParts";
import { ThreadContextChip } from "../ThreadContextChip";

/** `label` is the link's written text; an autolink has none. */
export function MarkdownThreadLink(props: {
  readonly environmentId: EnvironmentId;
  readonly link: ThreadLink;
  readonly label: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const candidates = threadLinkCandidates(props.link, props.environmentId);
  const writtenRef = candidates[0]!;
  const local = writtenRef.environmentId === props.environmentId;
  const written = useThreadShell(local ? writtenRef : null);
  const lookup = useEnvironmentQuery(
    written === null && local
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: writtenRef.environmentId,
          input: { threadIds: candidates.map((ref) => ref.threadId) },
        })
      : null,
  );
  const settled = lookup.isSuccess && !lookup.isPending;
  const target =
    written !== null
      ? { ref: writtenRef, metadata: written }
      : (candidates.flatMap((ref) => {
          const metadata = lookup.data?.[ref.threadId];
          return metadata ? [{ ref, metadata }] : [];
        })[0] ?? null);
  if (!local || (settled && target === null)) {
    const unknown = unknownThreadLinkLabel(props.link, props.environmentId, messages);
    return (
      <UnresolvedChip
        label={props.label ?? unknown}
        tooltip={unknown}
        {...(props.label === null
          ? {}
          : { copyMarkdown: formatThreadLink(writtenRef, props.label) })}
      />
    );
  }
  const ref = target?.ref ?? writtenRef;
  const title = target?.metadata.title.trim() || props.label || gt("Thread");
  return (
    <ThreadContextChip
      record={{ ...ref, title }}
      projectId={target?.metadata.projectId ?? null}
      copyMarkdown={formatThreadLink(ref, title)}
    />
  );
}
