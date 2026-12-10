import { getTranslationsSnapshot, GTProvider } from "gt-react";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { DiscoveryItemRow } from "./SourceControlSettings";

it("names the Git availability switch in the UI language", async () => {
  const translations = await getTranslationsSnapshot("zh");
  await using screen = await render(
    <GTProvider locale="zh" translations={translations}>
      <DiscoveryItemRow
        item={{
          kind: "git",
          implemented: true,
          label: "Git",
          status: "available",
          version: Option.some("2.47.0"),
          installHint: "Install Git",
          detail: Option.none(),
        }}
      />
    </GTProvider>,
  );
  await expect.element(screen.getByRole("switch")).toHaveAccessibleName("Git 可用性");
});
