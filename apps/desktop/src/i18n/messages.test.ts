import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { msg } from "gt-i18n";

import * as ElectronApp from "../electron/ElectronApp.ts";
import { applyLanguage, m } from "./messages.ts";

const layerSystemLanguages = (languages: ReadonlyArray<string>) =>
  Layer.succeed(ElectronApp.ElectronApp, {
    preferredSystemLanguages: Effect.succeed(languages),
  } as unknown as ElectronApp.ElectronApp["Service"]);

const fileMenu = () => m(msg("File", { $context: "menu bar title" }));

describe("desktop messages", () => {
  it.effect("writes the menu in Chinese and back in English", () =>
    Effect.gen(function* () {
      yield* applyLanguage("zh").pipe(Effect.provide(layerSystemLanguages(["en-US"])));
      assert.equal(fileMenu(), "文件");
      yield* applyLanguage("en").pipe(Effect.provide(layerSystemLanguages(["zh-CN"])));
      assert.equal(fileMenu(), "File");
    }),
  );

  it.effect("follows the system for a language SciOn no longer offers", () =>
    Effect.gen(function* () {
      yield* applyLanguage("ja").pipe(Effect.provide(layerSystemLanguages(["zh-CN"])));
      assert.equal(fileMenu(), "文件");
      yield* applyLanguage("ja").pipe(Effect.provide(layerSystemLanguages(["ja-JP", "de-DE"])));
      assert.equal(fileMenu(), "File");
    }),
  );
});
