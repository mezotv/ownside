import { ContextCancelation } from "@ownside/analytics-js/cancelation";
import type { AnalyticsClient } from "@ownside/analytics-js/client";
import { EventContext } from "@ownside/analytics-js/context";
import type { EventType } from "@ownside/analytics-js/context";
import { applyDestinationMiddleware } from "@ownside/analytics-js/middleware";
import type { DestinationMiddleware } from "@ownside/analytics-js/middleware";
import type { Plugin } from "@ownside/analytics-js/plugin";

export type Actions = Partial<
  Record<EventType, (context: EventContext) => void>
>;
interface DestinationDetails {
  alternativeNames?: string[];
  isLoaded?: () => boolean;
  load?: (client: AnalyticsClient) => void;
}

/** A destination in the page, with middleware like any other destination. */
export class LocalDestination implements Plugin<AnalyticsClient> {
  readonly alternativeNames: string[];
  readonly name: string;
  readonly type = "destination";
  readonly version = "0.0.1";
  readonly #actions: Actions;
  readonly #details: DestinationDetails;
  readonly #middleware: DestinationMiddleware[] = [];

  constructor(
    name: string,
    actions: Actions,
    details: DestinationDetails = {}
  ) {
    this.name = name;
    this.#actions = actions;
    this.#details = details;
    this.alternativeNames = details.alternativeNames ?? [];
  }

  readonly identify = (context: EventContext) =>
    this.#send("identify", context);
  readonly page = (context: EventContext) => this.#send("page", context);
  readonly track = (context: EventContext) => this.#send("track", context);

  readonly addMiddleware = (...middleware: DestinationMiddleware[]) => {
    this.#middleware.push(...middleware);
  };
  readonly isLoaded = () => this.#details.isLoaded?.() ?? true;
  readonly load = (_context: EventContext, client: AnalyticsClient) => {
    this.#details.load?.(client);
    return Promise.resolve();
  };

  async #send(type: EventType, context: EventContext) {
    const action = this.#actions[type];
    if (!action) {
      return context;
    }
    const event = await applyDestinationMiddleware(
      this.name,
      context.event,
      this.#middleware
    );
    if (!event) {
      return context.cancel(
        new ContextCancelation({
          reason: "dropped by destination middleware",
          retry: false,
        })
      );
    }
    action(new EventContext(event));
    return context;
  }
}
