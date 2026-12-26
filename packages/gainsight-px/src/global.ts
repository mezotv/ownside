import type { Value } from "@ownside/core/values";

import type { PxArgument } from "./arguments.js";
import type { ValidateEngagementSecurity } from "./engagement-check.js";
import type { PxConfig } from "./settings.js";

/** The function `window.aptrinsic`, or the stub that a page's snippet creates. */
export interface PxFunction {
  (...values: PxArgument[]): Value;
  /** The settings of the page. */
  c?: PxConfig;
  init?: boolean;
  /** The product key. */
  p?: string;
  /** Calls that wait for PX. */
  q?: Iterable<PxArgument>[];
  /** Checks engagements before an account publishes them. Shows nothing. */
  validateEngagementSecurity?: ValidateEngagementSecurity;
}
export interface Host extends Window {
  aptrinsic?: PxFunction;
}
