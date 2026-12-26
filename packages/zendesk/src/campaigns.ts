import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { matchingPaths } from "./conditions.js";
import type { VisitFacts } from "./conditions.js";
import type { Core } from "./core.js";
import { readRecord } from "./store.js";
import { bodyOf } from "./wire.js";

const longestInterval = 2_147_483;
const shortestInterval = 15;
const errorLimit = 3;
const recordName = "campaigns";
const shopTarget = 1;
const quietTimes = { shop: 24 * 3_600_000, support: 30 * 60_000 } as const;

export interface CampaignMessage {
  id: number;
  text: string;
  name: string;
  avatar?: string | undefined;
}
export interface ActiveCampaign {
  id: string;
  version: number;
  /** The signed campaign, which the service reads when the visitor answers. */
  signed: string;
  messages: CampaignMessage[];
}
interface Candidate {
  id: string;
  version: number;
  paths: Fields[string][];
  shop: boolean;
}
export interface CampaignSetup {
  facts: () => VisitFacts;
  /** Campaigns are for visitors who do not talk yet. */
  available: () => boolean;
}

const contentsOf = (jwt: string) => {
  const [, body = ""] = jwt.split(".");
  const bytes = Uint8Array.from(
    atob(body.replaceAll("-", "+").replaceAll("_", "/")),
    (letter) => letter.codePointAt(0) ?? 0
  );
  return parseFields(new TextDecoder().decode(bytes)) ?? {};
};
const messageOf = (value: Fields[string]): CampaignMessage => {
  const { author, content } = fieldsOf(value);
  const { avatarUrl, displayName } = fieldsOf(author);
  const [id = 0] = crypto.getRandomValues(new Uint32Array(1));
  return {
    avatar: textOf(avatarUrl),
    id,
    name: textOf(displayName) ?? "",
    text: textOf(fieldsOf(content).text) ?? "",
  };
};
const intervalOf = (value: Fields[string]) => {
  const seconds = numberOf(value) ?? 0;
  return Number.isInteger(seconds) &&
    seconds >= shortestInterval &&
    seconds <= longestInterval
    ? seconds
    : 0;
};

const isShop = (campaign: Fields) =>
  campaign.campaignTarget === shopTarget ||
  campaign.campaign_target === shopTarget;

/** Offer help when a page and its visitor match what the account asks for. */
export const createCampaigns = (core: Core, setup: CampaignSetup) => {
  const { analytics, config, events, state, store } = core;
  let list: Fields[] | undefined;
  let round: AbortController | undefined;
  let active: ActiveCampaign | undefined;

  const ask = async (path: string, body: Fields, signed: boolean) => {
    const { jwt, sessionToken, userId } = state.credentials;
    const headers = new Headers({
      "Accept-language": core.locale(),
      "Content-Type": "application/json",
    });
    if (signed && jwt) {
      headers.set("Authorization", `Bearer ${jwt}`);
    } else if (signed && userId && sessionToken) {
      headers.set(
        "Authorization",
        `Basic ${btoa(`${userId}:${sessionToken}`)}`
      );
    }
    const response = await fetch(`https://${config.host}${path}`, {
      body: JSON.stringify(body),
      headers,
      method: "POST",
      signal: core.signal,
    });
    if (!response.ok) {
      throw new Error(`Zendesk answered with status ${response.status}`);
    }
    return textOf(parseFields(await bodyOf(response, core.signal))?.jwt);
  };
  const rested = (campaign: Fields) => {
    const id = textOf(campaign.campaign_id) ?? "";
    const seen = readRecord(store, recordName)[id];
    if (!seen) {
      return true;
    }
    switch (fieldsOf(campaign.schedule).frequency) {
      case "web_once_per_customer": {
        return false;
      }
      case "web_once_per_browsing_session": {
        const quiet = isShop(campaign) ? quietTimes.shop : quietTimes.support;
        return Date.now() > (numberOf(fieldsOf(seen).dismissedAt) ?? 0) + quiet;
      }
      default: {
        return true;
      }
    }
  };
  const named = (name: "email" | "givenName" | "surname") =>
    store.readVisitor(name) ?? null;
  const choose = (candidates: readonly Candidate[], shop: boolean) => {
    if (shop) {
      return ask(
        "/api/v2/commerce/proactive_messaging",
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        {
          client_id: store.readOwn("buid"),
          integration_id: config.integrationId,
          campaign_paths: candidates.map(({ id, paths }) => ({
            campaign_id: id,
            path_ids: paths,
          })),
        },
        true
      );
    }
    const metadata = state.userMetadata;
    return ask(
      "/api/v2/cts/proactive_message",
      {
        campaign_paths: candidates.map(({ id, paths, version }) => ({
          path_ids: paths,
          pcm_id: id,
          version,
        })),
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        suncoAppUser: {
          givenName: named("givenName"),
          surname: named("surname"),
          email: named("email"),
          ...(metadata && { metadata }),
        },
      },
      false
    );
  };
  const stop = () => {
    round?.abort();
    round = undefined;
  };
  const show = (signed: string, candidates: readonly Candidate[]) => {
    const contents = contentsOf(signed);
    const id = textOf(fieldsOf(contents.campaign).id);
    const match = candidates.find((candidate) => candidate.id === id);
    if (!match || !setup.available()) {
      return;
    }
    stop();
    active = {
      id: match.id,
      messages: listOf(contents.messages).map(messageOf),
      signed,
      version: match.version,
    };
    analytics.campaign("sent", active.id, active.version);
    for (const message of active.messages) {
      // oxlint-disable-next-line sort-keys -- Page code reads the fields in this order.
      events.emit("proactiveMessageDisplayed", {
        proactiveMessageId: message.id,
        campaignId: active.id,
      });
    }
    core.changed();
  };
  const evaluate = async (group: readonly Fields[], signal: AbortSignal) => {
    const facts = setup.facts();
    const candidates = group
      .filter(rested)
      .map((campaign): Candidate => ({
        id: textOf(campaign.campaign_id) ?? "",
        paths: matchingPaths(campaign.paths, facts),
        shop: isShop(campaign),
        version: numberOf(campaign.version) ?? 0,
      }))
      .filter(({ paths }) => paths.length > 0);
    for (const shop of [false, true]) {
      const chosen = candidates.filter((candidate) => candidate.shop === shop);
      if (chosen.length) {
        // oxlint-disable-next-line no-await-in-loop -- Shop campaigns are only for visitors without another campaign.
        const signed = await choose(chosen, shop);
        if (signal.aborted) {
          return;
        }
        if (signed) {
          show(signed, chosen);
          return;
        }
      }
    }
  };
  const schedule = (
    group: readonly Fields[],
    delay: number,
    interval: number,
    signal: AbortSignal
  ) => {
    let errors = 0;
    const run = async () => {
      if (!(interval && document.hidden) && setup.available()) {
        try {
          await evaluate(group, signal);
        } catch {
          errors += 1;
        }
      }
      if (interval && errors < errorLimit) {
        later(signal, interval * 1000, () => {
          void run();
        });
      }
    };
    later(signal, delay * 1000, () => {
      void run();
    });
  };
  const start = () => {
    stop();
    if (!list || !setup.available() || active) {
      return;
    }
    round = new AbortController();
    const signal = AbortSignal.any([round.signal, core.signal]);
    const periodic =
      config.features.proactiveCampaignPeriodicEvaluation === true;
    const groups = Map.groupBy(list, ({ when }) => {
      const { duration, interval, type } = fieldsOf(when);
      const delay = type === "load_page" ? 0 : (numberOf(duration) ?? 0);
      return `${delay}:${periodic ? intervalOf(interval) : 0}`;
    });
    for (const [timing, group] of groups) {
      const [delay = 0, interval = 0] = timing.split(":").map(Number);
      schedule(group, delay, interval, signal);
    }
  };
  const load = async () => {
    const response = await fetch(
      `https://${config.host}/embeddable/campaigns/${config.integrationId}`,
      { signal: core.signal }
    );
    const reply = parseValue(await bodyOf(response, core.signal));
    list = response.ok ? listOf(reply).filter(isFields) : [];
    start();
  };

  return {
    get active() {
      return active;
    },
    /** Remember that the visitor saw the campaign, and take it away. */
    dismiss() {
      if (active) {
        const record = readRecord(store, recordName);
        store.writeOwn(
          recordName,
          JSON.stringify({
            ...record,
            [active.id]: { dismissedAt: Date.now() },
          })
        );
        active = undefined;
        core.changed();
      }
    },
    load() {
      if (config.proactive && store.analytics) {
        void quietly(load());
      }
    },
    restart: start,
    stop,
  };
};
export type Campaigns = ReturnType<typeof createCampaigns>;
