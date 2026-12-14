import type { AuthMcpClientAccess } from "@t3tools/contracts";
import { EyeIcon, type LucideIcon } from "lucide-react";
import { msg } from "gt-react";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";

export const accessConfig: Record<
  AuthMcpClientAccess,
  { readonly label: string; readonly description: string; readonly icon: LucideIcon }
> = {
  "read-only": {
    label: msg("Read only"),
    description: msg("Read subjects and threads. Cannot start, message or change anything."),
    icon: EyeIcon,
  },
  ...runtimeModeConfig,
};
