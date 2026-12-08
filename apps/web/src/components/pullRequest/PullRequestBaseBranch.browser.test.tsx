import type { ClientSettings } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  updateClientSettings,
} from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { initializeI18n } from "~/i18n/initializeI18n";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { ensureLocalApi } from "~/localApi";
import { PullRequestBaseBranch } from "./PullRequestBaseBranch";

it("groups the commits-behind count in the app language, not the browser's", async () => {
  const { persistence } = ensureLocalApi();
  let savedSettings: ClientSettings | null = null;
  using _readSettings = vi
    .spyOn(persistence, "getClientSettings")
    .mockImplementation(async () => savedSettings);
  using _writeSettings = vi
    .spyOn(persistence, "setClientSettings")
    .mockImplementation(async (settings) => {
      savedSettings = settings;
    });
  __resetClientSettingsPersistenceForTests();
  const setLanguage = async (language: string) => {
    await act(async () => {
      await updateClientSettings({ language });
      await whenLocaleReady();
    });
  };
  try {
    // The browser groups as "1.234" and the app language as "1,234", so the browser's cannot pass.
    using _browser = germanBrowser();
    startI18n();
    await setLanguage("zh");
    await using screen = await render(
      <I18nProvider>
        <PullRequestBaseBranch
          baseBranch="main"
          freshness={{ behindBy: 1234, methods: [] }}
          stacked={false}
          pending={false}
          onUpdate={() => {}}
        />
      </I18nProvider>,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector("button")?.getAttribute("aria-label")).toContain(
        "1,234",
      ),
    );
  } finally {
    await setLanguage("en");
    __resetClientSettingsPersistenceForTests();
    // Restore the GT fallback locale for tests that render without an I18nProvider.
    initializeI18n(() => {});
  }
});

/**
 * Makes the browser German until disposed: `navigator.languages` and every Intl default become
 * de-DE, which groups 1234 as "1.234" and dates as "25.11.2026". Chinese and English group as
 * "1,234", so text in the browser's format cannot pass for the app language's.
 */
function germanBrowser(): Disposable {
  const browserLocale = "de-DE";
  const restores: Array<() => void> = [];
  const replace = (target: object, key: string, value: unknown) => {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { value, configurable: true, writable: true });
    restores.push(() => {
      if (original) Object.defineProperty(target, key, original);
      else Reflect.deleteProperty(target, key);
    });
  };
  replace(navigator, "languages", Object.freeze([browserLocale]));
  replace(navigator, "language", browserLocale);
  for (const key of ["NumberFormat", "DateTimeFormat"] as const) {
    type Options = Intl.NumberFormatOptions & Intl.DateTimeFormatOptions;
    const Format: new (locales?: Intl.LocalesArgument, options?: Options) => object = Intl[key];
    const create = (locales: Intl.LocalesArgument | undefined, options: Options | undefined) =>
      new Format(locales ?? browserLocale, options);
    replace(
      Intl,
      key,
      new Proxy(Format, {
        apply: (_target, _this, args) => create(args[0], args[1]),
        construct: (_target, args) => create(args[0], args[1]),
      }),
    );
  }
  for (const [prototype, key] of [
    [Number.prototype, "toLocaleString"],
    [Date.prototype, "toLocaleString"],
    [Date.prototype, "toLocaleDateString"],
    [Date.prototype, "toLocaleTimeString"],
  ] as const) {
    const format = Reflect.get(prototype, key) as (
      this: unknown,
      locales?: Intl.LocalesArgument,
      options?: object,
    ) => string;
    replace(
      prototype,
      key,
      function (this: unknown, locales?: Intl.LocalesArgument, options?: object) {
        return format.call(this, locales ?? browserLocale, options);
      },
    );
  }
  return {
    [Symbol.dispose]() {
      for (const restore of restores.reverse()) restore();
    },
  };
}
