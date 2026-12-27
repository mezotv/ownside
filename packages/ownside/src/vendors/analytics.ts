import { createAdobeAnalytics } from "@ownside/adobe-analytics";
import { createAhrefs } from "@ownside/ahrefs";
import { createAmplitude } from "@ownside/amplitude";
import { createDatabuddy } from "@ownside/databuddy";
import { createFathom } from "@ownside/fathom";
import { createHeap } from "@ownside/heap";
import { createMatomo } from "@ownside/matomo";
import { createMixpanel } from "@ownside/mixpanel";
import { createOneDollarStats } from "@ownside/one-dollar-stats";
import { createPirsch } from "@ownside/pirsch";
import { createPlausible } from "@ownside/plausible";
import { createPromptwatch } from "@ownside/promptwatch";
import { createRybbit } from "@ownside/rybbit";
import { createStatable } from "@ownside/statable";
import { createUmami } from "@ownside/umami";
import { createVercelAnalytics } from "@ownside/vercel-analytics";

import { accepted, named, properties } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const ahrefs = (options: Settings<typeof createAhrefs>) =>
  named({
    account: options.key ?? options.domain,
    name: "ahrefs",
    open: (consent) =>
      createAhrefs({
        ...options,
        autoPageViews: false,
        consent,
        formSubmissions: false,
        linkClicks: false,
        pageViewOnLoad: false,
        scroll: false,
        visibility: false,
      }),
    page: (client) => client.pageView(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) =>
      client.sendEvent(event, { props: payload }),
  });

export const amplitude = (options: Settings<typeof createAmplitude>) =>
  named({
    account: options.apiKey,
    name: "amplitude",
    open: (consent, _grants, vitals) =>
      createAmplitude({
        ...options,
        autocapture: false,
        consent,
        defaultTracking: false,
        enableDiagnostics: false,
        fetchRemoteConfig: false,
        measureVitals: vitals?.enabled ? vitals.measure : undefined,
      }),
    page: (client) => client.track("[Amplitude] Page Viewed"),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum(client, { name, data }) {
      if (name !== "web_vitals") {
        client.track(name, data);
      }
    },
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const adobeAnalytics = (
  options: Settings<typeof createAdobeAnalytics>
) =>
  named({
    account: options.reportSuites,
    name: "adobe-analytics",
    open: (consent) => createAdobeAnalytics({ ...options, consent }),
    page: (client) => client.trackPageView(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event }) =>
      client.trackLink({ name: event, type: "custom" }),
  });

export const databuddy = (options: Settings<typeof createDatabuddy>) =>
  named({
    account: options.clientId,
    name: "databuddy",
    open: (consent, _grants, vitals) =>
      createDatabuddy({
        ...options,
        consent,
        measureVitals: vitals?.enabled ? vitals.measure : undefined,
        trackAttributes: false,
        trackErrors: false,
        trackInteractions: false,
        trackNetwork: false,
        trackOutgoingLinks: false,
        trackWebVitals: vitals?.enabled ?? false,
      }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum(client, { name, data }) {
      if (name !== "web_vitals") {
        client.track(name, data);
      }
    },
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const fathom = (options: Settings<typeof createFathom>) =>
  named({
    account: options.site,
    name: "fathom",
    open: (consent) =>
      createFathom({ ...options, auto: false, consent, spa: "off" }),
    page: (client) => client.trackPageview(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.trackEvent(event, payload),
  });

export const heap = (options: Settings<typeof createHeap>) =>
  named({
    account: options.envId,
    name: "heap",
    open: (consent) =>
      createHeap({
        ...options,
        consent,
        disablePageviewAutocapture: true,
        disableSessionReplay: true,
        disableTextCapture: true,
      }),
    page: (client) => client.trackPageview(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const matomo = (options: Settings<typeof createMatomo>) =>
  named({
    account: options.siteId,
    name: "matomo",
    open: (consent) =>
      createMatomo({
        ...options,
        consent,
        enableLinkTracking: false,
        trackPageView: false,
      }),
    page: (client) => client.tracker.trackPageView(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) =>
      client.tracker.trackEvent(
        "Ownside",
        event,
        undefined,
        Number.isFinite(payload.value) ? Number(payload.value) : undefined
      ),
  });

export const mixpanel = (options: Settings<typeof createMixpanel>) =>
  named({
    account: options.token,
    name: "mixpanel",
    open: (consent) =>
      createMixpanel({
        ...options,
        autocapture: false,
        consent,
        track_pageview: false,
      }),
    page: (client) => client.pageview(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum(client, { name, data }) {
      client.track(name, data);
    },
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const oneDollarStats = (
  options: Settings<typeof createOneDollarStats> = {}
) =>
  named({
    account: options.hostname ?? "site",
    name: "one-dollar-stats",
    open: (consent) =>
      createOneDollarStats({ ...options, autocollect: false, consent }),
    page: (client) => client.view(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.event(event, payload),
  });

export const pirsch = (options: Settings<typeof createPirsch>) =>
  named({
    account: options.identificationCode,
    name: "pirsch",
    open: (consent) =>
      createPirsch({
        ...options,
        consent,
        disableDownloads: true,
        disableHistory: true,
        disableOutboundLinks: true,
        disablePageViews: true,
      }),
    page: async (client) => {
      await client.pageView();
    },
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: async (client, { event, payload }) => {
      await client.event(event, {
        meta: Object.fromEntries(
          Object.entries(payload).map(([key, value]) => [key, String(value)])
        ),
      });
    },
  });

export const plausible = (options: Settings<typeof createPlausible>) =>
  named({
    account: options.domain,
    name: "plausible",
    open: (consent) =>
      createPlausible({ ...options, autoCapturePageviews: false, consent }),
    page: (client) => client.pageView(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client(event, { props: payload }),
  });

export const promptwatch = (options: Settings<typeof createPromptwatch>) =>
  named({
    account: options.projectId,
    name: "promptwatch",
    open: (consent) =>
      createPromptwatch({
        ...options,
        autoTrack: { clicks: false, pageView: false },
        consent,
      }),
    page: (client) => client.pageView(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: async (client, { event }) => accepted(await client.track(event)),
  });

export const rybbit = (options: Settings<typeof createRybbit>) =>
  named({
    account: options.siteId,
    name: "rybbit",
    open: (consent, _grants, vitals) =>
      createRybbit({
        ...options,
        autoTrackPageview: false,
        consent,
        measureVitals: vitals?.enabled ? vitals.measure : undefined,
        sessionReplay: false,
        ...(vitals && { webVitals: vitals.enabled }),
        trackButtonClicks: false,
        trackFormInteractions: false,
        trackOutbound: false,
        trackSpa: false,
      }),
    page: (client) => client.pageview(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum(client, { name, data }) {
      if (name !== "web_vitals") {
        client.event(name, data);
      }
    },
    send: (client, hit) => client.event(hit.event, properties(hit)),
  });

export const statable = (options: Settings<typeof createStatable>) =>
  named({
    account: options.siteId,
    name: "statable",
    open: (consent) => createStatable({ ...options, consent }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.event(event, payload),
  });

export const umami = (options: Settings<typeof createUmami>) =>
  named({
    account: options.websiteId,
    name: "umami",
    open: (consent) =>
      createUmami({
        ...options,
        autoPageview: false,
        autoTrack: false,
        consent,
      }),
    page: (client) => client.track(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const vercelAnalytics = (
  options: Settings<typeof createVercelAnalytics> = {}
) =>
  named({
    account: options.endpoint ?? "/_vercel/insights",
    name: "vercel-analytics",
    open: (consent) =>
      createVercelAnalytics({ ...options, consent, disableAutoTrack: true }),
    page: (client) => client.pageview(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum(client, { name, data }) {
      client.track(name, data);
    },
    send: (client, { event, payload }) => client.track(event, payload),
  });
