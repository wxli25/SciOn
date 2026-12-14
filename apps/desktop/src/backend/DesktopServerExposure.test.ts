import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DesktopServerExposure from "./DesktopServerExposure.ts";

it.effect("only binds the primary backend to loopback, including after a port change", () =>
  Effect.gen(function* () {
    const exposure = yield* DesktopServerExposure.DesktopServerExposure;
    for (const port of [3773, 4888]) {
      yield* exposure.configure({ port });
      const config = yield* exposure.backendConfig;
      assert.equal(config.port, port);
      assert.equal(config.bindHost, "127.0.0.1");
      assert.equal(config.httpBaseUrl.href, "http://127.0.0.1:" + port + "/");
    }
  }).pipe(Effect.provide(DesktopServerExposure.layer)),
);
