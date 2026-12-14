import { WS_METHODS } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

// A saved rule that binds Enter to the command palette only while the right panel is closed.
const panelConditionedEnter = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const keybindingsPath = (yield* Path.Path).join(T3_HOME, "userdata/keybindings.json");
  const original = (yield* fs.exists(keybindingsPath))
    ? yield* fs.readFileString(keybindingsPath)
    : null;
  return {
    save: fs.writeFileString(
      keybindingsPath,
      '[{ "key": "enter", "command": "commandPalette.toggle", "when": "!rightPanelOpen" }]\n',
    ),
    restore:
      original === null
        ? fs.remove(keybindingsPath, { force: true })
        : fs.writeFileString(keybindingsPath, original),
  };
});

test(
  "Enter sends from the composer while the right panel is open and a rule binds it when closed",
  WEB,
  async ({ t3, app, screen }) => {
    const keybindings = await runPromise(panelConditionedEnter);
    try {
      await runPromise(keybindings.save);
      const project = await t3.project("demo");
      const thread = await t3.thread({ project, title: "Panel work", messages: ["Start"] });

      // Wait until the saved rule is active before testing its panel condition.
      await runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const client = yield* rpcClient(T3_HOME, app.baseUrl!);
            yield* client[WS_METHODS.serverGetConfig]({}).pipe(
              Effect.repeat({
                until: (config) =>
                  config.keybindings.some(
                    (binding) =>
                      binding.command === "commandPalette.toggle" &&
                      binding.shortcut.key === "enter",
                  ),
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout("15 seconds"),
            );
          }),
        ),
      );
      await t3.open(thread);
      await screen.getByRole("button", "Toggle right panel").tap();
      await screen.getByRole("button", { name: "Toggle right panel", pressed: true }).waitFor();

      const composer = screen.getByTestId("composer-editor");
      await composer.tap();
      await composer.pressSequentially("Hello with the panel open");
      await composer.press("Enter");
      await app.screenshot("after-enter");
      await expect(composer).toHaveText("");
      await expect(screen.getByText("Hello with the panel open")).toBeVisible();
    } finally {
      await runPromise(keybindings.restore);
    }
  },
);
