import { T } from "gt-react";
import { useState } from "react";
import { Button } from "./ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { SidebarInset } from "./ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

// Older installs could disable the local service when using a remote computer.
// Keep that choice until the user explicitly asks for a restart.
export function LocalEnvironmentOff() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const enable = async () => {
    const bridge = window.desktopBridge;
    if (!bridge || pending) return;
    setPending(true);
    setFailed(false);
    try {
      await bridge.setLocalEnvironmentEnabled(true);
    } catch {
      setFailed(true);
      setPending(false);
    }
  };
  return (
    <SidebarInset className="h-dvh">
      <WorkspacePageHeader electron />
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>
            <T>This computer is off</T>
          </EmptyTitle>
          <EmptyDescription>
            {failed ? (
              <T>Could not enable this computer. Try again.</T>
            ) : (
              <T>Enable this computer to continue in SciOn.</T>
            )}
          </EmptyDescription>
        </EmptyHeader>
        <Button size="sm" disabled={pending} onClick={() => void enable()}>
          <T>Enable and restart</T>
        </Button>
      </Empty>
    </SidebarInset>
  );
}
