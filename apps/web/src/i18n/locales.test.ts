import { describe, expect, it } from "vite-plus/test";

import { resolveWebLocaleSelection, SUPPORTED_LOCALES } from "./locales";

describe("resolveWebLocaleSelection", () => {
  it("offers English and Chinese only", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "zh"]);
  });

  it.each([
    ["system", ["en-GB"], "en", undefined],
    ["system", ["zh-CN", "en-GB"], "zh", undefined],
    ["system", ["zh-TW", "en-GB"], "en", undefined],
    ["system", ["de-DE"], "en", undefined],
    ["en", ["en-GB"], "en", undefined],
    ["en", ["de-DE"], "en", "en"],
    ["zh", ["en-US"], "zh", "zh"],
    // A language saved before SciOn dropped it follows the system.
    ["de", ["en-US"], "en", undefined],
    ["de", ["zh-CN"], "zh", undefined],
  ] as const)("%s with browser languages %j", (language, browserLocales, catalog, formatting) => {
    expect(resolveWebLocaleSelection(language, browserLocales)).toEqual({
      catalogLocale: catalog,
      formattingLocale: formatting,
    });
  });

  it("system follows the desktop OS languages over the pinned browser list", () => {
    const pinned = ["en-US", "zh-CN", "zh"];
    expect(resolveWebLocaleSelection("system", pinned, ["zh-CN", "zh"])).toEqual({
      catalogLocale: "zh",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("system", pinned, [])).toEqual({
      catalogLocale: "en",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("zh", pinned, ["en-US"])).toEqual({
      catalogLocale: "zh",
      formattingLocale: "zh",
    });
  });
});
