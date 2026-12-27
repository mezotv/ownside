import type { observeVitals } from "@ownside/core/vitals";

import type { Bus } from "./bus.js";
import { createBus } from "./bus.js";
import type { Context } from "./context.js";
import { createEvents } from "./events.js";
import type { Events } from "./events.js";
import { watchExits } from "./exits.js";
import type { LuckyOrangeHosts } from "./hosts.js";
import type { HubSpotOptions } from "./integrations/hubspot.js";
import { linkIntegrations } from "./integrations/index.js";
import { createLiveView, rememberStart } from "./live-view.js";
import { startMessenger } from "./messenger/index.js";
import { createPages } from "./pages.js";
import type { Pages } from "./pages.js";
import { createPresence } from "./presence.js";
import { createQueue } from "./queue.js";
import { createRecorder } from "./recorder.js";
import { createSession } from "./session.js";
import type { Session } from "./session.js";
import type { Settings } from "./settings.js";
import { watchSignals } from "./signals.js";
import type { Reported } from "./signals.js";
import { createSocket } from "./socket.js";
import { createCookies } from "./store.js";
import { createVisitor } from "./visitor.js";
import { watchVitals } from "./vitals.js";

interface Started {
  events?: Events;
  pages?: Pages;
  session?: Session;
}
export interface RuntimeOptions {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  hubspot: HubSpotOptions;
  hosts: LuckyOrangeHosts;
  /** Turns on live view and chat, which signs in at the message server with this secret. */
  realtimeSecret?: string | undefined;
  /** Operators can read what a visitor types before it is sent. */
  typingPreview?: boolean | undefined;
}

interface ShopGlobals {
  Shopify?: { Shop?: unknown };
}
/** Shopify also loads the page in places without a shop, such as its editor. */
export const hasMessenger = (settings: Settings) => {
  const { Shopify }: ShopGlobals & Window = window;
  return (
    settings.has("features.messenger") && (!Shopify || Boolean(Shopify.Shop))
  );
};

/** Follow one visitor for as long as consent lasts. */
export const startRuntime = (
  signal: AbortSignal,
  shared: Bus,
  settings: Settings,
  {
    hosts,
    realtimeSecret,
    typingPreview = false,
    hubspot,
    measureVitals,
  }: RuntimeOptions,
  reported: Reported
) => {
  // Handlers of this visit end with it. The ones of the page stay on the shared bus.
  const bus = createBus(shared);
  signal.addEventListener("abort", bus.clear, { once: true });
  const cookies = createCookies();
  const socket = createSocket(
    signal,
    `wss://${hosts.ingestion}/socket.io/?EIO=3&transport=websocket`
  );
  void socket.open();
  // The later parts are filled in below.
  const started: Started = {};
  let early: (() => void) | undefined;
  const queue = createQueue({
    bus,
    hosts,
    onFlushed: (topic) => started.session?.settleQueue(topic),
    settings,
    signal,
    socket,
  });
  const context: Context = {
    bus,
    cookies,
    hosts,
    queue,
    settings,
    signal,
    socket,
  };
  const visitor = createVisitor(context);
  const visit = createSession(context, visitor, {
    onCreate(id, meta) {
      const report = () => {
        started.events?.save("Session Created", meta, { id });
      };
      // The first event of a visit already names the page.
      if (started.pages?.getPageId()) {
        report();
      } else {
        early = report;
      }
    },
  });
  started.session = visit;
  const pages = createPages(context, visit, {
    onCreate(id, meta) {
      early?.();
      early = undefined;
      started.events?.save("Page Viewed", meta, { id });
    },
    onTurn: (meta) => started.events?.signal("u-turn", meta),
  });
  started.pages = pages;
  const parts = { pages, session: visit, visitor };
  const tracked = createEvents(context, parts);
  started.events = tracked;

  const start = rememberStart(bus);
  visit.resume();
  pages.start();
  const presence =
    realtimeSecret === undefined
      ? undefined
      : createPresence(context, parts, realtimeSecret);
  watchSignals(context, tracked, reported);
  const recorder = settings.has("site.privacy.sessions")
    ? createRecorder(context, { events: tracked, pages, session: visit })
    : undefined;
  if (recorder && presence) {
    createLiveView(context, {
      presence,
      recorder,
      session: visit,
      start,
      visitor,
    });
  }
  if (recorder) {
    // The original only passes these on in sites that record.
    watchVitals(context, parts, measureVitals);
  }
  watchExits(context, { events: tracked, recorder, session: visit });
  linkIntegrations(context, { events: tracked, visitor }, hubspot);

  const messenger = hasMessenger(settings)
    ? startMessenger(context, {
        events: tracked,
        presence,
        session: visit,
        typingPreview,
        visitor,
      })
    : undefined;

  return {
    context,
    events: tracked,
    async flush() {
      await recorder?.flush();
      await queue.flush();
    },
    messenger,
    pages,
    presence,
    queue,
    recorder,
    session: visit,
    visitor,
  };
};
export type Runtime = ReturnType<typeof startRuntime>;
