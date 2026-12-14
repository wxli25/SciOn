import { assert, describe, expect, it } from "vite-plus/test";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { keybindingFromKeyboardEvent, resolveShortcutCommand } from "./keybindings";

describe("keybindingFromKeyboardEvent", () => {
  it("captures platform-specific mod shortcuts", () => {
    expect(
      keybindingFromKeyboardEvent(
        { key: "K", code: "KeyK", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
        "MacIntel",
      ),
    ).toBe("mod+shift+k");
    expect(
      keybindingFromKeyboardEvent(
        { key: "K", code: "KeyK", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        "Win32",
      ),
    ).toBe("mod+shift+k");
  });

  it("waits for a key when only a modifier is pressed", () => {
    expect(
      keybindingFromKeyboardEvent(
        {
          key: "Meta",
          code: "MetaLeft",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
        "MacIntel",
      ),
    ).toBeNull();
  });

  it.each([
    ["@", "Digit2", "mod+shift+2"],
    ['"', "Digit2", "mod+shift+2"],
    ["@", "Quote", "mod+shift+'"],
  ])("captures %s at %s by physical key", (key, code, expected) => {
    expect(
      keybindingFromKeyboardEvent(
        {
          key,
          code,
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: true,
        },
        "MacIntel",
      ),
    ).toBe(expected);
  });

  it("records layout punctuation while preserving physical Alt shortcuts; saved bindings still trigger", () => {
    for (const { key, code, altKey = false, shiftKey, expected, defaultInput } of [
      { key: "#", code: "Backslash", shiftKey: false, expected: "#", defaultInput: "\\" },
      {
        key: "'",
        code: "Backslash",
        shiftKey: true,
        expected: "shift+'",
        defaultInput: "shift+\\",
      },
      {
        key: "¡",
        code: "Digit1",
        altKey: true,
        shiftKey: false,
        expected: "alt+1",
        defaultInput: "alt+1",
      },
      {
        key: "π",
        code: "KeyP",
        altKey: true,
        shiftKey: false,
        expected: "alt+p",
        defaultInput: "alt+p",
      },
      // Dvorak Option+L and AZERTY Option+A: not the US glyph at its US key.
      {
        key: "¬",
        code: "KeyP",
        altKey: true,
        shiftKey: false,
        expected: "alt+¬",
        defaultInput: "alt+¬",
      },
      {
        key: "æ",
        code: "KeyQ",
        altKey: true,
        shiftKey: false,
        expected: "alt+æ",
        defaultInput: "alt+æ",
      },
    ]) {
      const pressed = {
        key,
        code,
        metaKey: false,
        ctrlKey: false,
        altKey,
        shiftKey,
      };
      expect(keybindingFromKeyboardEvent(pressed, "MacIntel")).toBe(defaultInput);
      const input = keybindingFromKeyboardEvent(pressed, "MacIntel", { layoutCharacter: true });
      expect(input).toBe(expected);
      assert(input);
      const shortcut = parseKeybindingShortcut(input);
      assert(shortcut);
      expect(
        resolveShortcutCommand(pressed, [{ command: "chat.new", shortcut }], {
          platform: "MacIntel",
        }),
      ).toBe("chat.new");
    }
  });

  it("captures Latin layout keys instead of their punctuation position", () => {
    expect(
      keybindingFromKeyboardEvent(
        {
          key: "m",
          code: "Semicolon",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
        "MacIntel",
      ),
    ).toBe("mod+m");
  });

  it("records the physical letter for Cyrillic and Greek layouts, so it works after switching back", () => {
    const record = (key: string, code: string) =>
      keybindingFromKeyboardEvent(
        { key, code, metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        "Linux x86_64",
        { layoutCharacter: true },
      );
    expect(record("л", "KeyK")).toBe("mod+k");
    expect(record("Л", "KeyK")).toBe("mod+k");
    expect(record("ν", "KeyN")).toBe("mod+n");
    expect(record("ö", "Semicolon")).toBe("mod+ö");
    const shortcut = parseKeybindingShortcut(record("л", "KeyK")!)!;
    const russianCtrlK = {
      key: "л",
      code: "KeyK",
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
    };
    expect(
      resolveShortcutCommand(russianCtrlK, [{ command: "chat.new", shortcut }], {
        platform: "Linux x86_64",
      }),
    ).toBe("chat.new");
  });

  it("records the physical letter for non-Latin Alt shortcuts on Linux and Windows", () => {
    const record = (platform: string) =>
      keybindingFromKeyboardEvent(
        { key: "и", code: "KeyB", metaKey: false, ctrlKey: true, altKey: true, shiftKey: false },
        platform,
        { layoutCharacter: true },
      );
    expect(record("Win32")).toBe("mod+alt+b");
    const recorded = record("Linux x86_64");
    expect(recorded).toBe("mod+alt+b");
    assert(recorded);
    const shortcut = parseKeybindingShortcut(recorded);
    assert(shortcut);
    for (const key of ["b", "и"]) {
      expect(
        resolveShortcutCommand(
          { key, code: "KeyB", metaKey: false, ctrlKey: true, altKey: true, shiftKey: false },
          [{ command: "chat.new", shortcut }],
          { platform: "Linux x86_64" },
        ),
      ).toBe("chat.new");
    }
  });
});
