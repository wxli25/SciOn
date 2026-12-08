import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";

import { getLocalFileManagerName } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting, type SettingsSearchItemId } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const OUTPUT_LANGUAGES = ["en", "zh"] as const;

/** Where SciOn keeps research material, and the language agents write it in. */
export function ResearchSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const environment = usePrimaryEnvironment();
  const config = environment?.serverConfig ?? null;
  const canOpen =
    useEnvironmentScope(environment?.environmentId ?? null, AuthOrchestrationOperateScope) &&
    (config?.availableEditors.includes("file-manager") ?? false);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const fileManager = getLocalFileManagerName(
    typeof navigator === "undefined" ? "" : navigator.platform,
    m,
  );

  const openFolder = (path: string) => {
    if (!environment) return;
    void (async () => {
      const result = await openInEditor({
        environmentId: environment.environmentId,
        input: { cwd: path, editor: "file-manager" },
      });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Could not open the folder"),
        description:
          (error instanceof Error ? thrownErrorMessage(error, m) : null) ??
          gt("The folder may not exist yet."),
      });
    })();
  };

  const folderRow = (id: SettingsSearchItemId, description: string, path: string | undefined) => (
    <SettingsRow
      {...setting(id)}
      description={
        <>
          {description}
          {path ? (
            <span
              data-research-folder
              className="mt-1 block font-mono text-xs break-all select-text"
            >
              {path}
            </span>
          ) : null}
        </>
      }
      control={
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!path || !canOpen}
          onClick={() => path && openFolder(path)}
        >
          {gt("Open in {fileManager}", { fileManager })}
        </Button>
      }
    />
  );

  return (
    <SettingsPageContainer>
      <SettingsSection id="research-folders" title={gt("Folders")}>
        {folderRow(
          "research-new-subjects-folder",
          gt(
            "New subjects are created here. A subject added from another folder stays where it is.",
          ),
          config?.newProjectsRoot,
        )}
        {folderRow(
          "research-paper-library",
          gt("Imported PDFs, one copy of each for every subject."),
          config?.researchFolders?.paperLibrary,
        )}
        {folderRow(
          "research-app-data",
          gt("Conversations, long-term memory and settings."),
          config?.researchFolders?.appData,
        )}
      </SettingsSection>

      <SettingsSection id="research-output" title={gt("Output")}>
        <SettingsRow
          {...setting("research-output-language")}
          description={gt("The language agents write answers, notes and files in.")}
          resetAction={
            settings.researchOutputLanguage !== DEFAULT_UNIFIED_SETTINGS.researchOutputLanguage ? (
              <SettingResetButton
                ariaLabel={gt("Reset research output language to default")}
                onClick={() =>
                  updateSettings({
                    researchOutputLanguage: DEFAULT_UNIFIED_SETTINGS.researchOutputLanguage,
                  })
                }
              />
            ) : null
          }
          control={
            <Select
              value={settings.researchOutputLanguage}
              onValueChange={(value) => {
                if (value === "en" || value === "zh" || value === "interface")
                  updateSettings({ researchOutputLanguage: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-40"
                aria-label={gt("Research output language")}
              >
                <SelectValue>
                  {settings.researchOutputLanguage === "interface"
                    ? gt("Follow interface language")
                    : nativeLanguageName(settings.researchOutputLanguage)}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="interface">
                  {gt("Follow interface language")}
                </SelectItem>
                {OUTPUT_LANGUAGES.map((locale) => (
                  <SelectItem hideIndicator key={locale} value={locale}>
                    {nativeLanguageName(locale)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
