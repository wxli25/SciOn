import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type EditorId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { useRemoteOpenResolution } from "../../remoteOpen";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { getLocalFileManagerName } from "../../lib/utils";
import { Button } from "../ui/button";
import type { FileManagerAction } from "./fileManagerAction";

export function FileManagerButton({
  environmentId,
  availableEditors,
  openInCwd,
  compact,
  fileManagerAction = "open",
}: {
  environmentId: EnvironmentId;
  availableEditors: readonly EditorId[];
  openInCwd: string | null;
  compact?: boolean;
  fileManagerAction?: FileManagerAction;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { state, isResolved } = useRemoteOpenResolution(environmentId);
  const open = useAtomCommand(shellEnvironment.openInEditor);
  if (
    !isResolved ||
    state.mode !== "local-exec" ||
    !availableEditors.includes("file-manager") ||
    fileManagerAction === "unavailable" ||
    !openInCwd
  )
    return null;
  const name = getLocalFileManagerName(navigator.platform, messages);
  const reveal = fileManagerAction === "reveal";
  const label = reveal
    ? gt("Show in {fileManager}", { fileManager: name })
    : gt("Open in {fileManager}", { fileManager: name });
  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon-sm" : "sm"}
      title={label}
      aria-label={label}
      disabled={!canOperate}
      onClick={() => {
        void open({
          environmentId,
          input: { cwd: openInCwd, editor: "file-manager", ...(reveal ? { reveal: true } : {}) },
        });
      }}
    >
      <FolderOpenIcon className="size-4" />
      {compact ? null : name}
    </Button>
  );
}
