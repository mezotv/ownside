import type { Fields } from "@ownside/core/values";

import type {
  AmplitudeEvent,
  EventOptions,
  Pending,
  Result,
} from "./events.js";

/** What plugins may use of the client. */
export interface ClientApi {
  flush: () => Pending;
  getDeviceId: () => string | undefined;
  getSessionId: () => number | undefined;
  getUserId: () => string | undefined;
  track: (
    event: string | AmplitudeEvent,
    properties?: Fields,
    options?: EventOptions
  ) => Pending<Result>;
}
