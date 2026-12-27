import { createAda } from "@ownside/ada";
import { createAppcues } from "@ownside/appcues";
import { createCrisp } from "@ownside/crisp";
import { createFrontChat } from "@ownside/front-chat";
import { createGainsightPx } from "@ownside/gainsight-px";
import { createGorgias } from "@ownside/gorgias";
import { createIntercom } from "@ownside/intercom";
import { createPendo } from "@ownside/pendo";
import { createWisepops } from "@ownside/wisepops";
import { createZendesk } from "@ownside/zendesk";

import { named, limited } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const ada = (options: Settings<typeof createAda>) =>
  limited({
    account: options.handle,
    name: "ada",
    open: (consent) => createAda({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const frontChat = (options: Settings<typeof createFrontChat>) =>
  limited({
    account: options.chatId,
    name: "front-chat",
    open: (consent) => createFrontChat({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const gorgias = (options: Settings<typeof createGorgias>) =>
  limited({
    account: options.appKey ?? (options.config && "config"),
    name: "gorgias",
    open: (consent) => createGorgias({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const zendesk = (options: Settings<typeof createZendesk>) =>
  limited({
    account: options.key,
    name: "zendesk",
    open: (consent) => createZendesk({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
  });

export const crisp = (options: Settings<typeof createCrisp>) =>
  named({
    account: options.websiteId,
    name: "crisp",
    open: (consent) => createCrisp({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const intercom = (options: Settings<typeof createIntercom>) =>
  named({
    account: options.appId,
    name: "intercom",
    open: (consent) => createIntercom({ ...options, consent }),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const appcues = (options: Settings<typeof createAppcues>) =>
  named({
    account: options.accountId,
    name: "appcues",
    open: (consent) => createAppcues({ ...options, consent }),
    page: (client) => client.page(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const gainsightPx = (options: Settings<typeof createGainsightPx>) =>
  named({
    account: options.productKey,
    countsFirstPage: true,
    name: "gainsight-px",
    open: (consent) => createGainsightPx({ ...options, consent }),
    page: (client) => {
      client.pageView();
    },
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => {
      client.track(event, payload);
    },
  });

export const pendo = (options: Settings<typeof createPendo>) =>
  named({
    account: options.apiKey,
    countsFirstPage: true,
    name: "pendo",
    open: (consent) => createPendo({ ...options, consent }),
    page: (client) => client.pageLoad(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const wisepops = (options: Settings<typeof createWisepops>) =>
  named({
    account: options.siteId,
    countsFirstPage: true,
    name: "wisepops",
    open: (consent) =>
      createWisepops({
        ...options,
        consent,
        options: { ...options.options, autoPageview: false },
      }),
    page: (client) => client.pageview(),
    purpose: "marketing",
    refuse: (client) => client.consent(false),
    send: (client, { event }) => client.event(event),
  });
