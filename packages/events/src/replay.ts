import type { Purpose } from "./vendor.js";

export const withheld: unique symbol = Symbol.for("@ownside/withheld");

export interface Withheld {
  readonly pending: readonly Purpose[];
  readonly refused: readonly Purpose[];
}
export interface ReplayOptions {
  readonly [withheld]?: Withheld | undefined;
}
