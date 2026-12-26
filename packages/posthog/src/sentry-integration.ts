import type { PostHog } from "./client.js";
import type { SentryEvent, SentryLevel } from "./sentry.js";

type Processor = <Event extends SentryEvent>(event: Event) => Event;

/** The integration for Sentry 7 and older. Use `sentryIntegration` with newer versions. */
export class SentryIntegration {
  readonly name = "posthog-js";
  readonly #processor: Processor;

  constructor(
    client: PostHog,
    organization?: string,
    projectId?: number,
    prefix?: string,
    severityAllowList?: SentryLevel[] | "*",
    sendExceptionsToPostHog = true
  ) {
    this.#processor = client.sentryIntegration({
      sendExceptionsToPostHog,
      ...(organization && { organization }),
      ...(projectId && { projectId }),
      ...(prefix && { prefix }),
      ...(severityAllowList && { severityAllowList }),
    }).processEvent;
  }
  setupOnce(add: (processor: Processor) => void) {
    add(this.#processor);
  }
}
