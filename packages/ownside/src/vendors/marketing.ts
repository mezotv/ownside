import { createActiveCampaignTracking } from "@ownside/activecampaign";
import { createClay } from "@ownside/clay";
import { createClearbit } from "@ownside/clearbit";
import { createDefaultCom } from "@ownside/default-com";
import { createEloquaTracking } from "@ownside/eloqua";
import { createHubSpot } from "@ownside/hubspot";
import { createInsider } from "@ownside/insider";
import { createKlaviyo } from "@ownside/klaviyo";
import { createMarketoMunchkin } from "@ownside/marketo";
import { createPardotTracking } from "@ownside/pardot";
import { createRb2b } from "@ownside/rb2b";
import { createRevnu } from "@ownside/revnu";
import { createVector } from "@ownside/vector";

import { accepted, named, limited, properties } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const activeCampaign = (
  options: Settings<typeof createActiveCampaignTracking>
) =>
  limited({
    account: options.accountId,
    countsFirstPage: true,
    name: "activecampaign",
    open: (consent) => createActiveCampaignTracking({ ...options, consent }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const clay = (options: Settings<typeof createClay>) =>
  named({
    account: options.siteId,
    name: "clay",
    open: (consent) => createClay({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const clearbit = (options: Settings<typeof createClearbit>) =>
  named({
    account: options.publishableKey,
    name: "clearbit",
    open: (consent) => createClearbit({ ...options, consent }),
    page: (client) => {
      client.page();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit) => {
      client.track(hit.event, properties(hit));
    },
  });

export const defaultCom = (options: Settings<typeof createDefaultCom>) =>
  limited({
    account: options.publicKey,
    name: "default-com",
    open: (consent, grants) =>
      createDefaultCom({
        ...options,
        consent: { analytics: grants.measurement, marketing: consent },
      }),
    purpose: "marketing",
    refuse: (client) =>
      client.setConsent({ analytics: false, marketing: false }),
    update: (client, grants) =>
      client.setConsent({
        analytics: grants.measurement,
        marketing: grants.marketing,
      }),
  });

export const eloqua = (options: Settings<typeof createEloquaTracking>) =>
  limited({
    account: options.siteId,
    name: "eloqua",
    open: (consent) => createEloquaTracking({ ...options, consent }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const hubspot = (options: Settings<typeof createHubSpot>) =>
  named({
    account: options.portalId,
    name: "hubspot",
    open: (consent, grants) =>
      createHubSpot({
        ...options,
        consent: {
          advertisement: consent,
          analytics: grants.measurement,
          functionality: consent,
        },
        pageView: false,
      }),
    page: (client) => client.trackPageView(),
    purpose: "marketing",
    refuse: (client) =>
      client.consent({
        advertisement: false,
        analytics: false,
        functionality: false,
      }),
    send: (client, { event, payload }) =>
      client.trackEvent({
        name: `pe${options.portalId}_${event}`,
        properties: payload,
      }),
    update: (client, grants) =>
      client.consent({
        advertisement: grants.marketing,
        analytics: grants.measurement,
        functionality: grants.marketing,
      }),
  });

export const insider = (options: Settings<typeof createInsider>) =>
  named({
    account: options.partner.pId,
    name: "insider",
    open: (consent) => createInsider({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) =>
      client.track([{ event_name: event, event_params: payload }]),
  });

export const klaviyo = (options: Settings<typeof createKlaviyo>) =>
  named({
    account: options.companyId,
    name: "klaviyo",
    open: (consent) =>
      createKlaviyo({ ...options, cacheEvents: false, consent, forms: false }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, hit, id) =>
      accepted(
        client.track(hit.event, {
          ...properties(hit),
          $event_id: id,
          ...(hit.amounts.value !== undefined && { $value: hit.amounts.value }),
        })
      ),
  });

export const marketo = (options: Settings<typeof createMarketoMunchkin>) =>
  limited({
    account: options.munchkinId,
    name: "marketo",
    open: (consent) =>
      createMarketoMunchkin({ ...options, apiOnly: true, consent }),
    page: (client) => client.visitWebPage(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const pardot = (options: Settings<typeof createPardotTracking>) =>
  limited({
    account: options.piAId,
    name: "pardot",
    open: (consent) => createPardotTracking({ ...options, consent }),
    page: (client) => client.pageView(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const rb2b = (options: Settings<typeof createRb2b>) =>
  limited({
    account: options.accountKey,
    name: "rb2b",
    open: (consent) => createRb2b({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.setConsent(false),
  });

export const revnu = (options: Settings<typeof createRevnu>) =>
  limited({
    account: options.siteKey,
    name: "revnu",
    names: { begin_checkout: "checkout_started" },
    open: (consent) => createRevnu({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client) => accepted(client.track("checkout_started")),
  });

export const vector = (options: Settings<typeof createVector>) =>
  limited({
    account: options.pixelId,
    countsFirstPage: true,
    name: "vector",
    open: (consent) => createVector({ ...options, consent }),
    page: (client) => client.page(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });
