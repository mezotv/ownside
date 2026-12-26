import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { ZendeskConfig } from "./config.js";
import { describeDevice } from "./device.js";
import type { Store } from "./store.js";
import { createId, reportClient, version } from "./wire.js";

const batchLimit = 10;
const keepaliveLimit = 65_536;
const pollDelay = 2000;
const urlLimit = 1000;
const samplingRate = 0.001;

export interface UsageContext {
  locale: string;
  userType: "anonymous" | "JWTAuth" | "seamlessAuth";
  multiConvoEnabled: boolean;
  canUserCreateMoreConversations: boolean;
  canUserSeeConversationList: boolean;
}
export interface AnalyticsSetup {
  config: ZendeskConfig;
  context: () => UsageContext;
  /** When the page made the queue stub. */
  startedAt?: number | undefined;
  signal: AbortSignal;
  store: Store;
}

/** Category and name of every usage report. */
const actions = {
  articleClicked: "article",
  channelLinkAttempted: "messenger",
  configLoadTime: "config",
  conversationAssigned: "conversation",
  conversationEndedByUser: "conversation",
  conversationOpened: "conversation",
  conversationRequested: "conversation",
  conversationTranscriptDownloaded: "conversation",
  endConversationButtonClicked: "conversation",
  extensionLaunched: "extension",
  firstMessageSent: "conversation",
  formListShown: "ticketSubmission",
  formOpened: "ticketSubmission",
  formSubmissionFailed: "ticketSubmission",
  formSubmitted: "ticketSubmission",
  messageSourceClicked: "conversation",
  newConversationButtonClicked: "conversation",
  open: "messenger",
  preConversationShown: "conversation",
  privacyNoticeClicked: "conversation",
  privacyNoticeShown: "conversation",
} as const;
export type UsageName = keyof typeof actions;

const shorten = (url: string) =>
  url.length > urlLimit
    ? `${url.slice(0, urlLimit)}-url-truncated-due-to-content-too-long`
    : url;
const inHelpCenter = () =>
  location.pathname.startsWith("/hc/") && "HelpCenter" in window;

/** Page views, campaign results and sampled usage reports. */
export const createAnalytics = (setup: AnalyticsSetup) => {
  const { config, signal, store } = setup;
  const quiet = config.features.reduceBlipping === true;
  const base = `https://${config.host}/frontendevents`;
  const pending = new Set<Promise<void>>();
  const reported = new Set<string>();
  const device = describeDevice();
  let batch: Fields[] = [];

  const post = async (kind: string, body: string, keepalive = false) => {
    await fetch(`${base}/${kind}?client=${reportClient}`, {
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: keepalive && new Blob([body]).size <= keepaliveLimit,
      method: "POST",
      signal,
    });
  };
  const track = (work: Promise<void>) => {
    const settled = (async () => {
      await quietly(work);
    })();
    pending.add(settled);
    void (async () => {
      await settled;
      pending.delete(settled);
    })();
  };
  const flush = (leaving = false) => {
    if (batch.length && store.analytics) {
      const body = JSON.stringify({ events: batch });
      batch = [];
      track(
        (async () => {
          try {
            await post("dl", body, leaving);
          } catch (error) {
            if (!leaving || !store.analytics || signal.aborted) {
              throw error;
            }
            await post("dl", body);
          }
        })()
      );
    }
  };
  /** One visit in a thousand reports usage. The choice lasts for the session. */
  const sampled = (name: string) => {
    if (store.readOwn(name, "sessionStorage") === "true") {
      return true;
    }
    const chosen = Math.random() < samplingRate;
    if (chosen) {
      store.writeOwn(name, "true", "sessionStorage");
    }
    return chosen;
  };
  const chosen = {
    api: sampled("sendApiBlips"),
    messenger: sampled("sendMessengerBlips"),
  };
  const add = (event: Fields) => {
    batch.push(event);
    if (batch.length === batchLimit) {
      flush();
    }
  };
  const allowed = () => store.analytics && !quiet && !signal.aborted;

  const pageView = (from = document.referrer || location.href) => {
    if (!allowed()) {
      return;
    }
    const started = setup.startedAt;
    track(
      post(
        "pv",
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        JSON.stringify({
          url: location.href,
          buid: store.readOwn("buid"),
          channel: "web_messenger",
          version,
          timestamp: new Date().toISOString(),
          suid: store.visit().id,
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          pageView: {
            pageTitle: document.title,
            referrer: from,
            time: 0,
            loadTime: started ? Date.now() - started : null,
            navigatorLanguage: navigator.language,
            userAgent: navigator.userAgent,
            helpCenterDedup: inHelpCenter(),
          },
        })
      )
    );
  };

  signal.addEventListener("abort", () => {
    batch = [];
  });
  window.addEventListener("beforeunload", () => flush(true), { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        flush(true);
      }
    },
    { signal }
  );
  return {
    /** Report a call of the page API once for each page. */
    api(name: string, args: readonly Value[]) {
      if (!allowed() || !chosen.api || reported.has(name)) {
        return;
      }
      reported.add(name);
      const visit = store.visit().id;
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      add({
        buid: store.readOwn("buid"),
        channel: "web_widget",
        suid: visit,
        timestamp: new Date().toISOString(),
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        userAction: {
          category: "api",
          action: name,
          label: null,
          value: { args: args.length > 1 ? [...args] : (args[0] ?? null) },
        },
        url: shorten(location.href),
        uuid: visit,
        version,
      });
    },
    campaign(
      action: "sent" | "opened" | "replied_to",
      campaignId: string,
      campaignVersion: number
    ) {
      if (!store.analytics || signal.aborted) {
        return;
      }
      track(
        post(
          "pca",
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          JSON.stringify({
            buid: store.readOwn("buid"),
            suid: store.visit().id,
            idempotencyToken: crypto.randomUUID(),
            channel: "web_widget",
            version,
            timestamp: new Date().toISOString(),
            proactiveCampaign: { action, campaignId, version: campaignVersion },
          })
        )
      );
    },
    async flush() {
      flush();
      await Promise.allSettled(pending);
    },
    pageView,
    usage(name: UsageName, value: Fields = {}) {
      if (!allowed() || !chosen.messenger) {
        return;
      }
      const { locale, ...abilities } = setup.context();

      const category = actions[name];
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      add({
        pageTitle: document.title,
        accept_language: locale,
        buid: store.readOwn("buid"),
        channel: "messaging",
        suid: store.visit().id,
        timestamp: new Date().toISOString(),
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        userAction: {
          category,
          action: name,
          label: category,
          value: {
            ...value,
            ...device,
            channelName: "Web",
            source: value.source ?? "",
            ...abilities,
            valueType: "Default",
          },
        },
        url: shorten(location.href),
        uuid: createId(),
        version,
      });
    },
    /** Look for navigation the way single-page applications need it. */
    watch(onMove: () => void) {
      let last = location.href;
      every(signal, pollDelay, () => {
        if (location.href !== last) {
          pageView(last);
          last = location.href;
          onMove();
        }
      });
    },
  };
};
export type Analytics = ReturnType<typeof createAnalytics>;
