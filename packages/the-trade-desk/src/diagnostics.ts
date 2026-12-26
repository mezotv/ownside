import { debugRequested, pixelVersion } from "./configs.js";
import { resolvePageValue } from "./parameters.js";
import type { PixelConfig } from "./types.js";

const longest = 300;

/** Diagnostics need the debug option, the `upjs_debug` address parameter or its storage key. */
const inspectable = (configs: PixelConfig[]) =>
  debugRequested() || configs.some(({ enableDebug }) => enableDebug);

export const dumpConfigs = (configs: PixelConfig[]) =>
  inspectable(configs)
    ? configs.map(({ dynamicParams, ...config }) => ({
        ...config,
        dynamicParamsConfig: Object.fromEntries(dynamicParams),
        pixelVersion,
      }))
    : undefined;

const resolve = (source: string) => {
  const resolution = source
    ? resolvePageValue(source)
    : { ok: false as const, reason: "not-found" as const };
  return resolution.ok && resolution.value.length > longest
    ? { ...resolution, value: `${resolution.value.slice(0, longest)}…` }
    : resolution;
};
/** Show what each dynamic parameter would resolve to now. */
export const dumpDynamicParams = (configs: PixelConfig[]) =>
  inspectable(configs)
    ? configs.flatMap(({ advertiserId, dynamicParams, merchantId }) =>
        [...dynamicParams].flatMap(([pixelId, params]) =>
          params.map((param) => ({
            ...param,
            advertiserId,
            merchantId:
              merchantId === undefined ? undefined : String(merchantId),
            pixelId,
            resolution: resolve(param.parameterValue),
          }))
        )
      )
    : undefined;
