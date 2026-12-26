import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { cleanProperties } from "./limits.js";
import type { Message } from "./messages.js";
import {
  campaign,
  device,
  library,
  referrer,
  searchKeyword,
} from "./page-facts.js";
import { snapshotDefinitions, snapshotProperties } from "./snapshots.js";

/** Add what the page and its URL say about a new user, session or page view. */
export const enrichMetadata = (engine: Engine, messages: Message[]) => {
  const { visitor } = engine;
  const { hash, path, query } = fieldsOf(visitor.record.setPath);
  const override: Fields = path || query || hash ? { hash, path, query } : {};
  const url = referrer(engine.referrer);
  const arrival = {
    referrer: url,
    search_keyword: searchKeyword(url),
  };
  const utm = campaign(override.query);
  const pageOf = (value: Value) => {
    const facts = fieldsOf(value);
    const { path: own } = fieldsOf(facts.url);
    const definitions = own
      ? snapshotDefinitions(engine, "pageview", String(own))
      : undefined;
    return {
      ...facts,
      properties: {
        ...fieldsOf(facts.properties),
        ...visitor.pageProperties,
        ...(own && snapshotProperties(engine, definitions)),
      },
      url: { ...fieldsOf(facts.url), ...override },
    };
  };
  const sessionOf = (value: Value) => {
    const session = fieldsOf(value);
    return {
      ...session,
      ...arrival,
      initial_pageview_info: pageOf(session.initial_pageview_info),
      utm,
    };
  };
  const enrich = (message: Message): Message => {
    const data: Fields = { ...message.data, device: device(engine) };
    if (message.type === "meta_user") {
      const user = fieldsOf(data.user);
      const initial = sessionOf(user.initial_session_info);
      data.user = { ...user, initial_session_info: initial };
    } else if (message.type === "meta_session") {
      data.session_info = sessionOf(data.session_info);
    } else {
      const page = pageOf(data.pageview_info);
      const custom = fieldsOf(data.overridePageviewInfo).url;
      const own = fieldsOf(data.pageview_info).url;
      data.pageview_info = custom ? { ...page, url: own } : page;
      if (messages.length > 1) {
        const session = fieldsOf(data.session_info);
        const first = fieldsOf(session.initial_pageview_info);
        data.session_info = {
          ...session,
          ...arrival,
          initial_pageview_info: {
            ...first,
            properties: page.properties,
            ...(!custom && {
              url: { ...fieldsOf(first.url), ...override },
            }),
          },
          ...(!custom && { utm }),
        };
      }
    }
    return { ...message, data };
  };
  const enriched = messages.map(enrich);
  visitor.accept(enriched);
  visitor.forgetPath();
  return enriched;
};

/** Tie events to the current user, session and page view. */
export const enrichEvents = (engine: Engine, messages: Message[]) => {
  const { envId, visitor } = engine;
  visitor.ensure();
  if (!visitor.isReady) {
    return [];
  }
  const {
    identity,
    pageviewId,
    pageviewProperties,
    sessionProperties,
    userId,
  } = visitor.record;
  const page = fieldsOf(pageviewProperties);
  const times = messages.map(({ data }) => numberOf(data.time) ?? 0);
  // An event cannot happen before its page view, so move the whole batch.
  const shift = Math.max(0, (numberOf(page.time) ?? 0) - Math.min(...times));
  return messages.map((message): Message => {
    const time = (numberOf(message.data.time) ?? 0) + shift;
    return {
      ...message,
      data: {
        ...message.data,
        base_library: library(engine),
        device: device(engine),
        env_id: envId,
        identity,
        pageview_info: { ...page, id: pageviewId },
        session_info: sessionProperties,
        time,
        user_id: userId,
      },
    };
  });
};

export const sanitize = (engine: Engine, messages: Message[]) =>
  messages.map((message): Message => {
    const { isAutotrack, properties, ...info } = fieldsOf(message.info);
    return properties && !isAutotrack
      ? {
          ...message,
          info: {
            ...info,
            isAutotrack,
            properties: cleanProperties(fieldsOf(properties), engine.logger),
          },
        }
      : message;
  });

const sources = new Set([
  "appcues",
  "chameleon",
  "contentsquare",
  "segment",
  "shopify",
]);
/** Build the tracked event. Events of known products carry their source. */
export const buildEvents = (engine: Engine, messages: Message[]) =>
  messages.map((message): Message => {
    const { event, isAutotrack, properties, source } = fieldsOf(message.info);
    const name = String(event);
    const origin = fieldsOf(source);
    const sourceName = name.toLowerCase().includes("chameleon")
      ? "chameleon"
      : textOf(origin.name);
    const isKnown = sources.has(sourceName?.toLowerCase() ?? "");
    const extra = {
      ...engine.eventProperties.all,
      ...fieldsOf(fieldsOf(properties).snapshotProperties),
    };
    const key = isKnown ? "source_properties" : "properties";
    return {
      ...message,
      data: {
        ...message.data,
        ...(Object.keys(extra).length > 0 && { properties: extra }),
        event: isAutotrack
          ? { interaction: fieldsOf(properties) }
          : { custom: { name, ...(properties && { [key]: properties }) } },
        ...(isKnown && {
          source_library: {
            ...origin,
            name: sourceName,
            platform: origin.platform ?? "web",
            version: origin.version ?? "0.0.0",
          },
        }),
      },
    };
  });

export const buildUserProperties = (engine: Engine, messages: Message[]) => {
  const [message] = messages;
  const { properties, time } = fieldsOf(message?.info);
  if (!message || Object.keys(fieldsOf(properties)).length === 0) {
    engine.telemetry.record("addUserProperties - no valid props");
    return [];
  }
  const data = {
    device: device(engine),
    env_id: engine.envId,
    library: library(engine),
    properties,
    time,
    user_id: engine.visitor.userId,
  };
  return [{ ...message, data }];
};
export const buildIdentity = (engine: Engine, messages: Message[]) =>
  messages.slice(0, 1).map((message): Message => {
    const { identity, time, user_id: userId } = fieldsOf(message.info);
    const data = {
      env_id: engine.envId,
      identity,
      library: library(engine),
      time,
      user_id: userId || engine.visitor.userId,
    };
    return { ...message, data };
  });
