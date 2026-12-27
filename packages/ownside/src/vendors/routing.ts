import { createAdobeTarget } from "@ownside/adobe-target";
import { createCloudflareZaraz } from "@ownside/cloudflare-zaraz";
import { createCustomerIo } from "@ownside/customer-io";
import { createDynamicYield } from "@ownside/dynamic-yield";
import { createGoogleTagManager } from "@ownside/google-tag-manager";
import { createHightouch } from "@ownside/hightouch";
import { createOptimizely } from "@ownside/optimizely";
import { createRudderStack } from "@ownside/rudderstack";
import { createSegment } from "@ownside/segment";

import { accepted, named, properties } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const customerIo = (options: Settings<typeof createCustomerIo>) =>
  named({
    account: options.writeKey,
    name: "customer-io",
    open: (consent) =>
      createCustomerIo({ ...options, consent, initialPageview: false }),
    page: async (client) => {
      await client.page();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.track(hit.event, properties(hit));
    },
  });

export const hightouch = (options: Settings<typeof createHightouch>) =>
  named({
    account: options.writeKey,
    name: "hightouch",
    open: (consent) =>
      createHightouch({ ...options, consent, initialPageview: false }),
    page: async (client) => {
      await client.page();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.track(hit.event, properties(hit));
    },
  });

export const segment = (options: Settings<typeof createSegment>) =>
  named({
    account: options.writeKey,
    name: "segment",
    open: (consent) =>
      createSegment({ ...options, consent, initialPageview: false }),
    page: async (client) => {
      await client.page();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.track(hit.event, properties(hit));
    },
  });

export const rudderstack = (options: Settings<typeof createRudderStack>) =>
  named({
    account: options.writeKey,
    name: "rudderstack",
    open: (consent) =>
      createRudderStack({ ...options, autoTrack: { enabled: false }, consent }),
    page: async (client) => {
      await client.page();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.track(hit.event, properties(hit));
    },
  });

export const cloudflareZaraz = (
  options: Settings<typeof createCloudflareZaraz> = {}
) =>
  named({
    account: options.endpoint ?? "site",
    countsFirstPage: true,
    name: "cloudflare-zaraz",
    open: (consent) =>
      createCloudflareZaraz({ ...options, consent, singlePage: false }),
    page: (client) => client.spaPageview(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.track(hit.event, properties(hit));
    },
  });

export const googleTagManager = (
  options: Settings<typeof createGoogleTagManager>
) =>
  named({
    account: options.id ?? "container",
    name: "google-tag-manager",
    open: (consent) => createGoogleTagManager({ ...options, consent }),
    page: (client) => {
      client.push({ event: "page_view" });
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit) => {
      client.push({ ...properties(hit), event: hit.event });
    },
  });

export const adobeTarget = (options: Settings<typeof createAdobeTarget>) =>
  named({
    account: options.datastreamId,
    name: "adobe-target",
    open: (consent) =>
      createAdobeTarget({ ...options, clickCollectionEnabled: false, consent }),
    page: async (client) => {
      await client.sendEvent({ type: "web.webpagedetails.pageViews" });
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: async (client, hit) => {
      await client.sendEvent({ data: properties(hit), type: hit.event });
    },
  });

export const dynamicYield = (options: Settings<typeof createDynamicYield>) =>
  named({
    account: options.sectionId,
    countsFirstPage: true,
    name: "dynamic-yield",
    open: (consent) => createDynamicYield({ ...options, consent }),
    page: (client) => client.page(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const optimizely = (options: Settings<typeof createOptimizely>) =>
  named({
    account: options.projectId ?? options.project?.projectId,
    name: "optimizely",
    open: (consent) => createOptimizely({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) =>
      accepted(client.track(event, { tags: payload })),
  });
