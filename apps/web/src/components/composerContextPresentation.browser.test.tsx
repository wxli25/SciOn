import type { PreviewAnnotationPayload } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { previewAnnotationContextId } from "~/lib/composerContextRecords";
import { render } from "../../test/render";
import {
  ComposerContextRecordsContext,
  ComposerContextReferenceChip,
  composerContextRecordsFromDraft,
} from "./composerContextPresentation";

const picked = (pageTitle: string | null): PreviewAnnotationPayload => ({
  id: "passage",
  pageUrl: "https://example.org/drift/notes.html?week=3",
  pageTitle,
  comment: "Is this number reliable?",
  elements: [],
  regions: [{ id: "region", rect: { x: 0, y: 0, width: 10, height: 10 } }],
  strokes: [],
  styleChanges: [],
  screenshot: null,
  createdAt: "2026-01-01T00:00:00.000Z",
});

it.each([
  { pageTitle: "Drift recalibration notes", named: "Drift recalibration notes" },
  // A page without a title is named by its address, once.
  { pageTitle: null, named: undefined },
])(
  "names the page of a picked passage by title $pageTitle and address",
  async ({ pageTitle, named }) => {
    const annotation = picked(pageTitle);
    await using screen = await render(
      <ComposerContextRecordsContext
        value={composerContextRecordsFromDraft({
          terminalContexts: [],
          previewAnnotations: [annotation],
        })}
      >
        <ComposerContextReferenceChip
          kind="preview-annotation"
          contextId={previewAnnotationContextId(annotation.id)}
          label={annotation.comment}
        />
      </ComposerContextRecordsContext>,
    );
    await screen
      .getByRole("button", { name: "Preview annotation, Is this number reliable?. Show details" })
      .click();
    const details = page.getByRole("dialog");
    await expect.element(details.getByText(annotation.pageUrl, { exact: true })).toBeVisible();
    expect(details.getByText(annotation.pageUrl, { exact: true }).elements()).toHaveLength(1);
    if (named) await expect.element(details.getByText(named, { exact: true })).toBeVisible();
    await expect.element(details.getByText(/Is this number reliable\?\s+1 region/)).toBeVisible();
  },
);
