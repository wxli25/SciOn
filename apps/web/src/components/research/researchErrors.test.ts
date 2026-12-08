import { type ResearchErrorKey, ResearchErrorText } from "@t3tools/contracts";
import { decodeMsg } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import en from "../../i18n/translations/en.json";
import zh from "../../i18n/translations/zh.json";
import type { MessageResolver } from "../../i18n/messages";
import { RESEARCH_ERROR_MESSAGES, researchErrorText } from "./researchErrors";

const KEYS = Object.keys(ResearchErrorText) as ResearchErrorKey[];

describe("researchErrorText", () => {
  it("has the same English as each research service error", () => {
    for (const key of KEYS) {
      expect(decodeMsg(RESEARCH_ERROR_MESSAGES[key]), key).toBe(ResearchErrorText[key]);
    }
  });

  it("has a Chinese translation of each research service error", () => {
    const catalog: Record<string, unknown> = zh;
    for (const key of KEYS) {
      const id = Object.entries(en).find(([, text]) => text === ResearchErrorText[key])?.[0];
      expect(id, key).toBeDefined();
      expect(catalog[id!], key).toMatch(/[一-鿿]/);
    }
  });

  it("shows a known error through the window's resolver and leaves other text as it is", () => {
    const resolve = ((message: string) => `translated:${decodeMsg(message)}`) as MessageResolver;
    expect(researchErrorText(ResearchErrorText.memoryFull, resolve)).toBe(
      `translated:${ResearchErrorText.memoryFull}`,
    );
    expect(researchErrorText("Something else.", resolve)).toBe("Something else.");
  });
});
