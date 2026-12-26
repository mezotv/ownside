import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { LuckyOrangeApi } from "./api.js";
import { reportBots } from "./bots.js";
import { keepTime } from "./clock.js";
import {
  allowsTracking,
  followConsent,
  forgetVisitor,
} from "./consent-status.js";
import type { EventOptions } from "./events.js";
import { hasMessenger, startRuntime } from "./runtime.js";
import type { Runtime, RuntimeOptions } from "./runtime.js";
import type { Settings } from "./settings.js";
import { createCookies, names } from "./store.js";

/** Run Lucky Orange with the settings of a site. */
export const startTag = (
  signal: AbortSignal,
  settings: Settings,
  options: RuntimeOptions
) => {
  const { hosts } = options;
  const cookies = createCookies();
  let runtime: Runtime | undefined;
  let visit: AbortController | undefined;
  let wasGranted = false;
  let hasCheckedBots = false;
  const reported = { hasTiming: false };
  let api: LuckyOrangeApi | undefined;

  const setConsentStatus = (consented: boolean) => {
    const isGranted = visit !== undefined;
    if (signal.aborted || consented === isGranted) {
      return;
    }
    const isResumed = consented && wasGranted;
    if (consented) {
      visit = new AbortController();
      wasGranted = true;
    } else {
      visit?.abort();
      visit = undefined;
      runtime = undefined;
      forgetVisitor(cookies);
    }
    const bus = api?.$internal.bus;
    bus?.emit("Consent Changed", { consent: consented });
    if (!visit) {
      bus?.emit("Consent Withdrawn", null);
      return;
    }
    const life = AbortSignal.any([visit.signal, signal]);
    if (bus) {
      runtime = startRuntime(life, bus, settings, options, reported);
      if (!hasCheckedBots) {
        hasCheckedBots = true;
        reportBots(runtime.context);
      }
    }
    if (isResumed) {
      bus?.emit("Consent Resumed", null);
    }
  };
  /** The cookie keeps later visits from starting. The current one ends like a withdrawal. */
  const optOut = () => {
    cookies.write(names.optOut, "1");
    setConsentStatus(false);
  };
  const getInfoLink = () => {
    const uid = cookies.read(names.uid);
    return `https://${hosts.privacy}/${uid ? `visitor/${uid}` : ""}`;
  };
  const identify = (
    user: Fields | string | null | undefined,
    meta?: Fields
  ) => {
    const isUser = user === null || user === undefined || isText(user);
    void (isUser
      ? runtime?.visitor.identify(user, meta)
      : runtime?.visitor.identify(null, user));
  };

  /** An event belongs to a page that the same task creates after it, as in the original. */
  const track = (name: string, meta?: Fields) => {
    const events = runtime?.events;
    queueMicrotask(() => events?.trackUser(name, meta));
  };
  const getPageId = () => runtime?.pages.getPageId() ?? null;
  const createPage = () => runtime?.pages.create();
  const expose = (lo: LuckyOrangeApi) => {
    const { $internal: internal } = lo;
    internal.expose("settings", settings);
    lo.$internal.expose(
      "privacy",
      {
        getConsentStatus: () => visit !== undefined,
        getInfoLink,
        getOptOutStatus: () => Boolean(cookies.read(names.optOut)),
        optOut,
        setConsentStatus: (consented) => setConsentStatus(Boolean(consented)),
      },
      { internal: false }
    );
    internal.expose("queue", {
      push: (topic, payload) => runtime?.queue.push(topic, payload),
    });
    internal.expose(
      "visitor",
      {
        getVisitCount: () => runtime?.visitor.getVisitCount() ?? 1,
        getVisitorId: () => runtime?.visitor.getVisitorId(),
        identify,
      },
      { internal: false }
    );
    internal.expose(
      "session",
      {
        clear: () => runtime?.session.clear(),
        create: () => runtime?.session.create(),
        expire: () => runtime?.session.expire(),
        extendExpiration: () => runtime?.session.extendExpiration(),
        get: (name, fallback) => runtime?.session.get(name, fallback),
        getClientVersion: () => runtime?.session.getClientVersion() ?? "",
        getSessionId: () => runtime?.session.getSessionId(),
        isExpired: () => runtime?.session.isExpired() ?? true,
        set: (name: string, value: Value) => runtime?.session.set(name, value),
      },
      { internal: false }
    );
    internal.expose(
      "pages",
      { create: createPage, getPageId },
      { internal: false }
    );
    internal.expose("pages", {
      create: createPage,
      getPageId,
      getPathHash: () => runtime?.pages.getPathHash() ?? 0,
      getUrlHash: () => runtime?.pages.getUrlHash() ?? 0,
    });
    internal.expose("events", {
      track: (name: string, meta?: Fields, about?: EventOptions) => {
        runtime?.events.track(name, meta, about);
      },
    });
    internal.expose(
      "events",
      {
        track,
      },
      { internal: false }
    );
    if (hasMessenger(settings)) {
      internal.bus.on("Messenger Closed", () => runtime?.messenger?.close());
      internal.expose(
        "messenger",
        {
          close: () => internal.bus.emit("Messenger Closed", null),
          open: () => {
            void runtime?.messenger?.open();
          },
        },
        { internal: false }
      );
    }
    if (settings.has("site.privacy.sessions")) {
      internal.expose("recording", {
        getTree: () => runtime?.recorder?.getTree(),
      });
      internal.expose(
        "recording",
        {
          start: () => runtime?.recorder?.start(),
          stop: () => runtime?.recorder?.stop(),
        },
        { internal: false }
      );
    }
  };

  // The page can keep the LO object, whose methods must not reach an ended visit.
  signal.addEventListener(
    "abort",
    () => {
      visit = undefined;
      runtime = undefined;
    },
    { once: true }
  );
  keepTime(signal, hosts, settings);
  return {
    flush: async () => {
      await runtime?.flush();
    },
    identify,
    /** Fill the LO object and start the first visit. */
    open(lo: LuckyOrangeApi) {
      api = lo;
      expose(lo);
      followConsent(signal, settings, cookies, setConsentStatus);
      if (allowsTracking(settings, cookies)) {
        setConsentStatus(true);
      }
    },
    get runtime() {
      return runtime;
    },
    setConsentStatus,
    track,
  };
};
export type Tag = ReturnType<typeof startTag>;
