import type { Fields } from "@ownside/core/values";

import { isEmpty, isFilled, present } from "./checks.js";
import type { Identity } from "./identity.js";
import type { RenderResult } from "./render.js";

/** The events that Target sends on the document. */
export const targetEvents = {
  CONTENT_RENDERING_FAILED: "at-content-rendering-failed",
  CONTENT_RENDERING_NO_OFFERS: "at-content-rendering-no-offers",
  CONTENT_RENDERING_REDIRECT: "at-content-rendering-redirect",
  CONTENT_RENDERING_START: "at-content-rendering-start",
  CONTENT_RENDERING_SUCCEEDED: "at-content-rendering-succeeded",
  LIBRARY_LOADED: "at-library-loaded",
  REQUEST_FAILED: "at-request-failed",
  REQUEST_START: "at-request-start",
  REQUEST_SUCCEEDED: "at-request-succeeded",
} as const;

interface EventDetail {
  analyticsDetails?: Fields[];
  error?: Error | RenderResult[] | undefined;
  execution?: RenderResult[];
  mbox?: string | undefined;
  redirect?: boolean;
  responseTokens?: Fields[];
  url?: string;
}
/** The `detail` of every event of Target. */
export interface TargetEventDetail extends EventDetail {
  tracking: { deviceId?: string; sessionId: string };
  type: string;
}

export const createEvents =
  (identity: Identity, signal: AbortSignal) =>
  (name: keyof typeof targetEvents, given: EventDetail = {}) => {
    if (signal.aborted) {
      return;
    }
    const type = targetEvents[name];
    const { analyticsDetails, error, execution, mbox, redirect } = given;
    const { responseTokens, url } = given;
    const sessionId = identity.sessionId();
    const deviceId = identity.deviceId();
    const detail: TargetEventDetail = {
      tracking: { sessionId, ...(isFilled(deviceId) && { deviceId }) },
      type,
      ...(present(mbox) && { mbox }),
      ...(present(error) && { error }),
      ...(present(url) && { url }),
      ...(!isEmpty(analyticsDetails) && { analyticsDetails }),
      ...(!isEmpty(responseTokens) && { responseTokens }),
      ...(!isEmpty(execution) && { execution }),
      ...(redirect !== undefined && { redirect }),
    };
    document.dispatchEvent(new CustomEvent(type, { detail }));
  };
export type SendEvent = ReturnType<typeof createEvents>;
