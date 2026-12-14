import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

interface LocalBackendConfig {
  readonly port: number;
  readonly bindHost: string;
  readonly httpBaseUrl: URL;
}

export class DesktopServerExposure extends Context.Service<
  DesktopServerExposure,
  {
    readonly backendConfig: Effect.Effect<LocalBackendConfig>;
    readonly configure: (input: { readonly port: number }) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/backend/DesktopServerExposure") {}

// Only the primary Windows/macOS/Linux backend uses this address. WSL has its own transport.
const localConfig = (port: number): LocalBackendConfig => ({
  port,
  bindHost: "127.0.0.1",
  httpBaseUrl: new URL("http://127.0.0.1:" + port),
});

export const layer = Layer.effect(
  DesktopServerExposure,
  Effect.gen(function* () {
    const state = yield* Ref.make(localConfig(0));
    return DesktopServerExposure.of({
      backendConfig: Ref.get(state),
      configure: Effect.fn("DesktopServerExposure.configure")(
        ({ port }: { readonly port: number }) => Ref.set(state, localConfig(port)),
      ),
    });
  }),
);
