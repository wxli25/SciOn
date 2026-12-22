import {
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { request } from "../rpc/client.ts";
import { Atom } from "effect/reactivity";

import { createEnvironmentRpcQueryAtomFamily, type QueryAnswerHandler } from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";

export function createReviewEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly onDiffPreviewAnswer?: QueryAnswerHandler<
      ReviewDiffPreviewInput,
      ReviewDiffPreviewResult
    >;
  } = {},
) {
  const diffPreview = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:review:diff-preview",
    tag: WS_METHODS.reviewGetDiffPreview,
    staleTimeMs: 5_000,
    execute: Effect.fn("review.diffPreview")(function* (
      input: ReviewDiffPreviewInput,
      emit: (value: ReviewDiffPreviewResult) => Effect.Effect<void>,
      previous: Option.Option<ReviewDiffPreviewResult>,
    ) {
      const hasCompletePreview = Option.exists(previous, (preview) => !preview.incomplete);
      if (
        !hasCompletePreview &&
        input.sourceKind &&
        !input.file &&
        !input.commitSha &&
        !input.trackedOnly
      ) {
        const tracked = yield* request(WS_METHODS.reviewGetDiffPreview, {
          ...input,
          trackedOnly: true,
        });
        // Older servers ignore trackedOnly and already return the complete preview.
        if (!tracked.incomplete) return tracked;
        yield* emit(tracked);
        if (tracked.completionToken !== undefined) {
          return yield* request(WS_METHODS.reviewGetDiffPreview, {
            ...input,
            completionToken: tracked.completionToken,
          });
        }
      }
      return yield* request(WS_METHODS.reviewGetDiffPreview, input);
    }),
    ...(options.onDiffPreviewAnswer === undefined ? {} : { onAnswer: options.onDiffPreviewAnswer }),
  });
  return {
    diffPreview,
  };
}
