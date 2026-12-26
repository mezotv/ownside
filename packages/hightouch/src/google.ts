import type { AnalyticsEvent } from "@ownside/analytics-js/context";
import type { Fields, Value } from "@ownside/analytics-js/values";

import { LocalDestination } from "./local-destination.js";

/** Which page calls a Google destination receives. */
export interface PageOptions {
  /** Every page call. It defaults to off. */
  trackAllPages?: boolean;
  /** Page calls with a category. It defaults to on. */
  trackCategorizedPages?: boolean;
  /** Page calls with a name. It defaults to on. */
  trackNamedPages?: boolean;
}
export interface GtagOptions extends PageOptions {
  /** One or more tags that receive the events. */
  measurementId?: string | string[];
}
interface GooglePage extends Window {
  dataLayer?: Fields[];
  gtag?: (command: string, name: string, fields: Fields) => void;
}

/** The event name for a page call, unless the options leave it out. */
const pageName = (
  { category, name }: AnalyticsEvent,
  {
    trackAllPages = false,
    trackCategorizedPages = true,
    trackNamedPages = true,
  }: PageOptions
) =>
  trackAllPages ||
  (trackNamedPages && name) ||
  (trackCategorizedPages && category)
    ? ["Viewed", category, name, "Page"].filter(Boolean).join(" ")
    : undefined;

const present = (name: string, value: Value): Fields =>
  value ? { [name]: value } : {};

const send = (command: string, name: string, fields: Fields) => {
  const { gtag }: GooglePage = window;
  if (!gtag) {
    throw new Error("The page has no gtag function");
  }
  gtag(command, name, fields);
};

/** Forward events to the gtag function that the page already has. */
export const gtagDestination = (options: GtagOptions) => {
  const tags = [options.measurementId ?? []].flat().filter(Boolean);
  const target = tags.length ? tags : undefined;
  const forward = (name: string, event: AnalyticsEvent) => {
    send("event", name, {
      ...present("user_id", event.userId),
      ...present("hightouch_anonymous_id", event.anonymousId),
      ...present("send_to", target),
      ...event.properties,
    });
  };
  return new LocalDestination("gtag", {
    identify({ event: { userId } }) {
      if (userId) {
        for (const tag of tags) {
          send("config", tag, { user_id: userId });
        }
      }
    },
    page({ event }) {
      const name = pageName(event, options);
      if (name) {
        forward(name, event);
      }
    },
    track({ event }) {
      forward(event.event ?? "", event);
    },
  });
};

const push = (name: string | undefined, event: AnalyticsEvent) => {
  const { dataLayer }: GooglePage = window;
  if (!dataLayer) {
    throw new Error("The page has no data layer");
  }
  dataLayer.push({
    ...present("userId", event.userId),
    ...present("hightouchAnonymousId", event.anonymousId),
    event: name,
    ...event.properties,
  });
};

/** Forward events to the data layer of Google Tag Manager. */
export const tagManagerDestination = (options: PageOptions) =>
  new LocalDestination("Google Tag Manager", {
    page({ event }) {
      const name = pageName(event, options);
      if (name) {
        push(name, event);
      }
    },
    track({ event }) {
      push(event.event, event);
    },
  });
