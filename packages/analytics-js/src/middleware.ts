import { ContextCancelation } from "./cancelation.js";
import type { AnalyticsEvent, Integrations } from "./context.js";
import { Facade } from "./facade.js";
import { everyEvent } from "./plugin.js";
import type { Plugin } from "./plugin.js";

type Next = (payload: Facade | null) => void;
/** Sees every event before any destination. It is dropped unless next gets a payload. */
export type SourceMiddleware = (step: {
  integrations: Integrations;
  next: Next;
  payload: Facade;
}) => Promise<void> | void;
/** Sees the events of one destination. Call next(null) to drop an event there. */
export type DestinationMiddleware = (step: {
  integration: string;
  next: Next;
  payload: Facade;
}) => Promise<void> | void;

const facadeOf = (event: AnalyticsEvent) =>
  new Facade(event, { traverse: false });

export const sourceMiddlewarePlugin = (
  middleware: SourceMiddleware,
  integrations: Integrations
): Plugin => ({
  isLoaded: () => true,
  // The registration resolves once the plugin is in place.
  load: () => Promise.resolve(),
  name: `Source Middleware ${middleware.name}`,
  type: "before",
  version: "0.1.0",
  ...everyEvent(async (context) => {
    let passed = false;
    await middleware({
      integrations,
      next(payload) {
        passed = payload !== null;
        if (payload) {
          context.event = payload.obj;
        }
      },
      payload: facadeOf(context.event),
    });
    if (!passed) {
      throw new ContextCancelation({
        reason: "Middleware `next` function skipped",
        retry: false,
        type: "middleware_cancellation",
      });
    }
    return context;
  }),
});

/** Run the middleware of one destination on a copy of the event. */
export const applyDestinationMiddleware = async (
  integration: string,
  event: AnalyticsEvent,
  middleware: readonly DestinationMiddleware[],
  signal?: AbortSignal
): Promise<AnalyticsEvent | null> => {
  let current = facadeOf(event).obj;
  for (const step of middleware) {
    if (signal?.aborted) {
      return null;
    }
    const passed: Facade[] = [];
    // oxlint-disable-next-line no-await-in-loop -- Each step sees the previous result.
    await step({
      integration,
      next: (payload) => {
        passed.length = 0;
        if (payload) {
          passed.push(payload);
        }
      },
      payload: facadeOf(current),
    });
    const [payload] = passed;
    if (!payload) {
      return null;
    }
    current = payload.obj;
  }
  return current;
};
