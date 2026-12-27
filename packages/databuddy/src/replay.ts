import { createReplay } from "./recorder/index.js";
import type { ReplayOptions, ReplayPlugin } from "./recorder/index.js";

export type { ReplayOptions, ReplayPlugin } from "./recorder/index.js";

/** Record sessions when passed as `replay` to `createDatabuddy` or `installDatabuddy`. */
export const replay =
  (options: ReplayOptions = {}): ReplayPlugin =>
  (signal, host) =>
    createReplay(signal, host, options);
