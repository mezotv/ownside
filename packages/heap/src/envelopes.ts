import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Message } from "./messages.js";
import { schemas, toJson } from "./protocol.js";

/** Numbers that Heap stores with waiting messages. */
export const Endpoint = Object.freeze({ Identify: 1, Track: 0, User: 2 });
type EndpointNumber = (typeof Endpoint)[keyof typeof Endpoint];
/** A message as Heap keeps it until it is delivered. */
export interface Envelope {
  kind?: number;
  payload: Fields;
  timestamp: number;
  type: EndpointNumber;
}

const deviceOf = (value: Value): Fields => {
  const { uach, user_agent: userAgent } = fieldsOf(value);
  const hints = fieldsOf(uach);
  return {
    uach: {
      browserVersion: hints.browser_version,
      model: hints.model,
      platformVersion: hints.platform_version,
    },
    userAgent,
  };
};
const pageviewOf = (value: Value): Fields => {
  const pageview = fieldsOf(value);
  return {
    ...pageview,
    previousPage: pageview.previous_page,
    sourceProperties: pageview.source_properties,
    time: numberOf(pageview.time),
  };
};
const sessionOf = (value: Value): Fields => {
  const session = fieldsOf(value);
  return {
    ...session,
    initialPageviewInfo: pageviewOf(session.initial_pageview_info),
    utm: fieldsOf(session.utm),
  };
};
const nodeOf = (value: Value): Fields => {
  const node = fieldsOf(value);
  return {
    attributes: Object.fromEntries(
      listOf(node.attributes)
        .map(fieldsOf)
        .map(({ name, value: content }) => [String(name), content])
    ),
    href: node.href || "",
    nodeHtmlClass: listOf(node.classes).join(" "),
    nodeId: node.id || "",
    nodeName: node.tagName || "",
    nodeText: node.targetText || "",
  };
};
const eventOf = (value: Value): Fields => {
  const { custom, interaction } = fieldsOf(value);
  if (isFields(interaction)) {
    return {
      interaction: {
        builtin: interaction.kind,
        hierarchy: interaction.hierarchy,
        nodes: listOf(interaction.nodes).map(nodeOf),
        sourceProperties: interaction.source_properties,
      },
    };
  }
  const { name, properties, source_properties: source } = fieldsOf(custom);
  return { custom: { name, properties, sourceProperties: source } };
};

const messageOf = (data: Fields, envId: string): Fields => {
  const details = fieldsOf(data.cs_properties);
  return {
    application: fieldsOf(data.application),
    baseLibrary: fieldsOf(data.base_library),
    csProperties: {
      csPid: details.cs_pid,
      csPvid: details.cs_pvid,
      csSn: details.cs_sn,
      csTs: details.cs_ts,
      csUu: details.cs_uu,
    },
    device: deviceOf(data.device),
    envId,
    id: data.id,
    identity: data.identity,
    sessionInfo: sessionOf(data.session_info),
    sessionReplay: data.session_replay,
    time: data.time,
    userId: data.user_id,
  };
};
const userOf = (data: Fields): Fields => {
  const user = isFields(data.user) ? data.user : undefined;
  const common = {
    envId: data.env_id,
    initialDevice: deviceOf(data.device),
    userId: data.user_id,
  };
  return user
    ? {
        ...common,
        initialApplication: fieldsOf(data.application),
        initialSessionInfo: sessionOf(user.initial_session_info),
        library: data.base_library,
        sessionReplay: data.session_replay,
      }
    : { ...common, library: data.library, properties: data.properties };
};

const build = ({ data, type }: Message, envId: string): Envelope => {
  const timestamp = numberOf(data.time) ?? Date.now();
  const track = (kind: number, extra: Fields) => ({
    kind,
    payload: toJson(schemas.message, { ...messageOf(data, envId), ...extra }),
    timestamp,
    type: Endpoint.Track,
  });
  const { pageview_info: pageview, properties } = data;
  switch (type) {
    case "core_track": {
      return track(0, {
        event: isPresent(data.event) ? eventOf(data.event) : undefined,
        pageviewInfo: pageviewOf(pageview),
        properties,
        sourceLibrary: data.source_library,
      });
    }
    case "meta_session": {
      return track(1, { session: {} });
    }
    case "meta_pageview": {
      return track(1, {
        pageview: {},
        pageviewInfo: pageviewOf(pageview),
        properties,
      });
    }
    case "core_identify_v3": {
      const payload = toJson(schemas.identity, {
        envId: data.env_id,
        identity: data.identity,
        library: data.library,
        time: data.time,
        userId: data.user_id,
      });
      return { payload, timestamp, type: Endpoint.Identify };
    }
    default: {
      const payload = toJson(schemas.user, userOf(data));
      return { payload, timestamp, type: Endpoint.User };
    }
  }
};

export const isDeliverable = ({ payload, type }: Envelope) => {
  const session = fieldsOf(payload.sessionInfo);
  return (
    Boolean(payload.envId && payload.userId) &&
    (type !== Endpoint.Track || Boolean(session.id && session.time))
  );
};
/** Turn a message into what Heap stores and sends, or undefined when it is incomplete. */
export const envelope = (message: Message, envId: string) => {
  const result = build(message, envId);
  return isDeliverable(result) ? result : undefined;
};
/** Read a stored envelope. Other scripts can write to the same place. */
export const readEnvelope = (value: Value): Envelope | undefined => {
  const { kind, payload, timestamp, type } = fieldsOf(value);
  const endpoint = Object.values(Endpoint).find((known) => known === type);
  const time = numberOf(timestamp);
  if (endpoint === undefined || time === undefined || !isFields(payload)) {
    return undefined;
  }
  const number = numberOf(kind);
  return {
    payload,
    timestamp: time,
    type: endpoint,
    ...(number !== undefined && { kind: number }),
  };
};
