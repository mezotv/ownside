import type { AnalyticsClient } from "@ownside/analytics-js/client";
import type { EventContext } from "@ownside/analytics-js/context";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { textOf } from "@ownside/analytics-js/values";

import type { CustomerIoClient } from "./client.js";
import {
  reportMessages,
  reportProblem,
  reportRejectedJwt,
} from "./in-app-events.js";
import type { InAppListener } from "./in-app-events.js";
import { Messaging } from "./in-app/messaging.js";
import type { ColorScheme, Endpoints, Environment } from "./in-app/types.js";
import { createInbox } from "./inbox.js";

export const inAppName = "Customer.io In-App Plugin";

export interface InAppOptions {
  _env?: Environment;
  _logging?: boolean;
  /** Show messages to visitors that are not identified yet. */
  anonymousInApp?: boolean;
  colorScheme?: ColorScheme;
  /** Only show the messages that the page itself holds. */
  embedOnly?: boolean;
  enabled?: boolean;
  /** Your own proxies in front of Customer.io. */
  endpoints?: Endpoints;
  /** Hears when messages open, close, fail or get a click. */
  events?: InAppListener;
  /** The site ID of the workspace. */
  siteId?: string;
}

const mount = async ({ embeds }: Messaging) => {
  try {
    await embeds.mount();
  } catch (error) {
    reportProblem(`Failed to mount embedded messages: ${String(error)}`);
  }
};

/** Messages that Customer.io shows in the page, and the inbox. */
export const inAppMessages = (
  client: CustomerIoClient,
  options: InAppOptions,
  signal: AbortSignal
): Plugin<AnalyticsClient> => {
  let messaging: Messaging | undefined;
  let loaded = false;

  const nameVisitor = (active: Messaging) => {
    // Reading the ID can store a new one.
    const id = signal.aborted ? undefined : client.user().anonymousId();
    if (id) {
      active.attributes.set("cio_anonymous_id", id);
    }
  };
  const identify = async (context: EventContext) => {
    const id = client.user().id();
    await (id ? messaging?.setUser(id) : messaging?.clearUser());
    return context;
  };
  const reset = async () => {
    if (messaging && !signal.aborted) {
      const active = messaging;
      await active.clearUser();
      active.attributes.clear();
      nameVisitor(active);
    }
  };

  return {
    identify,
    isLoaded: () => loaded,
    async load(context) {
      const { embedOnly = false, siteId = "" } = options;
      if (!embedOnly && !siteId) {
        reportProblem("siteId is required. Can't initialize.");
        return;
      }
      const active = new Messaging(
        {
          colorScheme: options.colorScheme,
          embedOnly,
          endpoints: options.endpoints,
          env: options._env,
          logging: options._logging,
          siteId,
          useAnonymousSession: options.anonymousInApp,
        },
        signal
      );
      nameVisitor(active);
      messaging = active;
      reportRejectedJwt(active, options.events);
      const jwt = embedOnly
        ? undefined
        : client.takeUserJwt((next) => active.setUserJwt(next));
      if (jwt !== undefined) {
        await active.setUserJwt(jwt);
      }
      await active.start();
      await identify(context);
      if (jwt !== undefined) {
        // A visitor without an ID was just cleared, and the token with it.
        await active.setUserJwt(jwt);
      }
      client.on("reset", reset);
      reportMessages(client, active, options.events);
      client.inbox = (...topics) => createInbox(client, active, topics);
      client.embed = async (payload) => {
        await active.embeds.show(payload);
      };
      loaded = true;
      void mount(active);
    },
    name: inAppName,
    page(context) {
      if (messaging && loaded) {
        const { name, url } = context.event.properties ?? {};
        const route = textOf(name ?? url);
        if (route) {
          void messaging.setRoute(route);
        }
        void mount(messaging);
      }
      return context;
    },
    type: "before",
    version: "0.0.1",
  };
};
