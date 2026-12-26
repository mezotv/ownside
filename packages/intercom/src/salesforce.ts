import { pause, quietly } from "@ownside/core/async";
import { every, later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, rowsOf } from "./data.js";
import type { ServerEvent } from "./event-stream.js";
import { readEventStream } from "./event-stream.js";
import type { Services } from "./services.js";

type Parts = Pick<Services, "data" | "metrics" | "session" | "signal">;

const area = "localStorage";
const activeTabKey = "intercom.salesforce-messaging-active-tab-id";
const salesforceHost = /^https:\/\/[\w-]+\.my\.salesforce-scrt\.com$/u;
const heartbeat = 5000;
const lease = 60_000;
const tokenCheck = 60_000;
const activityDelay = 1000;
const maximumFailures = 3;
const activity = ["mousemove", "click", "keyup", "focus"] as const;
const eventTypes = new Set([
  "CONVERSATION_CLOSE_CONVERSATION",
  "CONVERSATION_MESSAGE",
  "CONVERSATION_PARTICIPANT_CHANGED",
  "CONVERSATION_ROUTING_RESULT",
  "CONVERSATION_TYPING_STARTED_INDICATOR",
  "CONVERSATION_TYPING_STOPPED_INDICATOR",
]);

interface Place {
  environment: string;
  hostname: string;
  organization: string;
  /** The visitor has to prove who they are. */
  verified: boolean;
}

const placeOf = (value: Fields): Place | undefined => {
  const hostname = textOf(value.hostname) ?? "";
  return salesforceHost.test(hostname)
    ? {
        environment:
          textOf(value.environmentIdentifier) ??
          textOf(value.environmentId) ??
          "",
        hostname,
        organization: idOf(value.organizationId),
        verified: value.userVerificationEnabled === true,
      }
    : undefined;
};
const stateKey = (app: string, environment: string) =>
  `intercom.salesforce-messaging-client-state-${app}${environment ? `-${environment}` : ""}`;
/** Whether a signed token is past the time that it names. */
const expired = (token: string) => {
  const [, payload] = token.split(".");
  if (!payload) {
    return false;
  }
  try {
    const { exp } =
      parseFields(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))) ??
      {};
    return (numberOf(exp) ?? Infinity) * 1000 <= Date.now();
  } catch {
    return false;
  }
};
const closed = (conversation: Fields) =>
  conversation.state === "state_closed" ||
  Boolean(conversation.prevent_end_user_replies);

/**
 * Hand a conversation over to Salesforce messaging. Only one tab holds the
 * connection; it takes over when the tab before it goes silent.
 */
const connect = (
  { data, session, signal }: Parts,
  place: Place,
  known: Fields
) => {
  const app = session.appId;
  const tab = crypto.randomUUID();
  const heartbeatKey = `intercom.salesforce-messaging-heartbeat-${app}`;
  const key = stateKey(app, place.environment);
  let token: Fields = fieldsOf(known.inAppMessagingConfig);
  let renewed = numberOf(known.lastTokenResetTime) ?? 0;
  let fetching: Promise<void> | undefined;
  let stream: AbortController | undefined;
  let failures = 0;
  let creating = false;
  let beating: (() => void) | undefined;
  const handed = new Set<string>();

  const post = (path: string, params: Fields) =>
    session.read(`/standalone/salesforce/${path}`, params);
  const active = () => readStorage(area, activeTabKey) === tab;
  const access = () => textOf(token.accessToken);
  const identity = () => {
    const { settings } = session.state;
    return (
      textOf(settings.salesforce_identity_token) ??
      textOf(fieldsOf(data.user.custom_attributes).salesforce_identity_token)
    );
  };
  const connectionType = () => {
    const { endUser } = fieldsOf(token.context);
    const subject = idOf(fieldsOf(endUser).subject).toLowerCase();
    if (subject.includes("/unauth/")) {
      return "unverified";
    }
    return subject.includes("/auth/") ? "verified" : "unknown";
  };
  const save = () => {
    if (active()) {
      // oxlint-disable-next-line sort-keys -- Intercom's script reads the same record.
      const record = {
        appId: app,
        hostname: place.hostname,
        organizationId: place.organization,
        environmentId: place.environment,
        inAppMessagingConfig: access() ? token : null,
        lastTokenResetTime: renewed,
        userVerificationEnabled: place.verified,
      };
      writeStorage(area, key, JSON.stringify(record));
    }
  };
  const restore = () => {
    const stored = parseFields(readStorage(area, key)) ?? {};
    const config = fieldsOf(stored.inAppMessagingConfig);
    if (config.accessToken) {
      token = config;
      renewed = numberOf(stored.lastTokenResetTime) ?? 0;
    }
  };
  const beat = () =>
    writeStorage(
      area,
      heartbeatKey,
      JSON.stringify({ lastSeenAt: Date.now(), tabId: tab })
    );
  const claim = () => {
    if (active()) {
      return;
    }
    writeStorage(area, activeTabKey, tab);
    restore();
    beat();
    beating ??= every(signal, heartbeat, () => {
      if (active()) {
        beat();
      } else {
        beating?.();
        beating = undefined;
      }
    });
  };
  const claimIfFree = () => {
    const holder = parseFields(readStorage(area, heartbeatKey)) ?? {};
    const age = Date.now() - (numberOf(holder.lastSeenAt) ?? 0);
    const held =
      holder.tabId === readStorage(area, activeTabKey) &&
      age >= 0 &&
      age <= lease;
    if (!held) {
      claim();
    }
  };

  const receive = async (event: ServerEvent) => {
    failures = 0;
    if (!eventTypes.has(event.type)) {
      return;
    }
    const answer = await post("events", {
      access_token: access(),
      events: JSON.stringify([
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        { id: event.id, type: event.type, data: parseValue(event.data) },
      ]),
    });
    const id = Number(event.id);
    if (answer && id >= Number(token.lastEventId ?? 0)) {
      token.lastEventId = id;
      save();
    }
  };
  const listen = async () => {
    stream?.abort();
    const controller = new AbortController();
    stream = controller;
    const lifetime = AbortSignal.any([signal, controller.signal]);
    await quietly(
      readEventStream(
        `${place.hostname}/eventrouter/v1/sse`,
        {
          Authorization: `Bearer ${access() ?? ""}`,
          "Last-Event-Id": idOf(token.lastEventId),
          "X-Org-Id": place.organization,
        },
        lifetime,
        (event) => {
          void receive(event);
        }
      )
    );
    if (lifetime.aborted) {
      return;
    }
    stream = undefined;
    failures += 1;
    if (failures <= maximumFailures) {
      later(signal, Math.min(1000 * 2 ** failures, 10_000), () => {
        void listen();
      });
    }
  };

  const fetchToken = async () => {
    const answer = await post("get_token", {
      tab_id: tab,
      ...(identity() && { salesforce_identity_token: identity() }),
    });
    if (answer?.ok) {
      renewed = Date.now();
      token = fieldsOf(answer.body);
      save();
      if (data.features.salesforce_miaw_event_stream_reconnect === true) {
        void listen();
      }
    }
  };
  const getToken = async () => {
    if (!active()) {
      return;
    }
    fetching ??= fetchToken();
    await fetching;
    fetching = undefined;
  };
  const refresh = async () => {
    const unproven = !access() || connectionType() === "unverified";
    if ((place.verified || identity()) && unproven) {
      await getToken();
      return;
    }
    if (!access() || !active()) {
      return;
    }
    const answer = await post("update_token", { access_token: access() });
    if (answer?.ok) {
      token.accessToken = fieldsOf(answer.body).accessToken;
      save();
      void listen();
      return;
    }
    token = {};
    save();
    await getToken();
  };
  const fresh = () => {
    const current = access();
    return current !== undefined && !(place.verified && expired(current));
  };
  /** Find a token that works, from this tab, another tab or the service. */
  const recover = async () => {
    if (!fresh()) {
      restore();
    }
    if (!fresh()) {
      await getToken();
    }
    if (!access()) {
      restore();
    }
    return fresh();
  };

  const create = async (id: string) => {
    if (!active() || creating) {
      return;
    }
    creating = true;
    const params = { access_token: access(), conversation_id: id, tab_id: tab };
    let wait: number | undefined;
    const answer = await session.read(
      "/standalone/salesforce/create_conversation",
      params,
      {
        onFailure(refused) {
          const { retry_after: after, retryable } = fieldsOf(
            fieldsOf(refused?.value).body
          );
          wait = retryable === true ? numberOf(after) : undefined;
        },
      }
    );
    creating = false;
    if (answer?.ok) {
      void listen();
    } else if (wait) {
      await pause(signal, wait);
      await create(id);
    }
  };

  const wake = () => {
    if (!active() && document.visibilityState === "visible") {
      claim();
      void refresh();
    }
  };
  let woken = -Infinity;
  const onActivity = () => {
    const now = performance.now();
    if (now - woken >= activityDelay) {
      woken = now;
      wake();
    }
  };
  for (const name of activity) {
    window.addEventListener(name, onActivity, { passive: true, signal });
  }
  document.addEventListener("visibilitychange", onActivity, { signal });
  window.addEventListener(
    "storage",
    ({ key: changed, newValue }) => {
      const next = parseFields(newValue) ?? {};
      if (
        changed === key &&
        fieldsOf(next.inAppMessagingConfig).accessToken &&
        (!access() || (numberOf(next.lastTokenResetTime) ?? 0) > renewed)
      ) {
        restore();
        void listen();
      }
    },
    { signal }
  );
  every(signal, tokenCheck, () => {
    if (place.verified && active() && access() && !fresh()) {
      void getToken();
    }
  });
  signal.addEventListener(
    "abort",
    () => {
      if (active()) {
        writeStorage(area, activeTabKey, null);
        writeStorage(area, heartbeatKey, null);
      }
    },
    { once: true }
  );
  if (document.visibilityState === "visible") {
    claim();
  }

  return {
    async check(id: string) {
      if (!active() || !access()) {
        return;
      }
      const answer = await post("health_check", {
        access_token: access(),
        connection_type: connectionType(),
        conversation_id: id,
        tab_id: tab,
      });
      if (!answer?.ok && connectionType() === "verified") {
        await getToken();
      }
      if (answer?.ok && !stream && failures > maximumFailures) {
        failures = 0;
        void listen();
      }
    },
    async handOver(id: string) {
      claimIfFree();
      if (!active() || handed.has(id)) {
        return;
      }
      handed.add(id);
      await (access() ? refresh() : getToken());
      if (access()) {
        await create(id);
      }
    },
    refresh,
    async send(path: string, params: Fields) {
      if (await recover()) {
        await post(path, { access_token: access(), ...params });
      }
    },
  };
};

type Client = ReturnType<typeof connect>;

const plainText = (html: string) =>
  new DOMParser().parseFromString(html, "text/html").body.textContent;

/** Conversations that a bot escalated to Salesforce messaging. */
export const createSalesforce = (services: Parts) => {
  const { data, metrics, session, signal } = services;
  let client: Client | undefined;
  let looking: Promise<Client | undefined> | undefined;

  const start = (value: Fields, known: Fields = {}) => {
    const place = placeOf(value);
    if (place && !signal.aborted) {
      client ??= connect(services, place, known);
    }
    return client;
  };
  /** Continue the connection of an earlier page. */
  const stored = () => {
    const known = parseFields(readStorage(area, stateKey(session.appId, "")));
    return client ?? (known ? start(known, known) : undefined);
  };
  const lookUp = async () => {
    const answer = await session.read(
      "/standalone/salesforce/get_inapp_config"
    );
    const found = answer?.ok ? start(fieldsOf(answer.body)) : undefined;
    await found?.refresh();
    return found;
  };
  const handOver = async (value: Fields, id: string) => {
    metrics.add(["received_nexus", "handover_to_salesforce_in_app_messaging"], {
      conversation_id: id,
    });
    await (stored() ?? start(value))?.handOver(id);
  };

  return {
    handOver: (event: Fields) =>
      quietly(handOver(event, idOf(event.conversationId))),
    /** Look after the escalated conversations that the service returned. */
    async review(conversations: readonly Fields[]) {
      const escalated = conversations.filter(
        (item) => item.escalated_to_salesforce === true && !closed(item)
      );
      if (!escalated.length) {
        return;
      }
      let current = stored();
      if (!current) {
        looking ??= lookUp();
        current = await looking;
        looking = undefined;
      }
      for (const item of escalated) {
        const id = idOf(item.id);
        void quietly(
          item.salesforce_external_reference
            ? (current?.check(id) ?? Promise.resolve())
            : (current?.handOver(id) ?? Promise.resolve())
        );
      }
    },
    /** Pass on what the visitor wrote. */
    async send(id: string, part: Fields) {
      const current = stored();
      const { escalated_to_salesforce: escalated } =
        data.conversations.get(id) ?? {};
      if (!current || escalated !== true) {
        return;
      }
      const joined = data.features.salesforce_miaw_coalesce_paragraphs === true;
      let waiting: { id: string; texts: string[] } | undefined;
      const flush = async () => {
        if (waiting) {
          const { id: first, texts } = waiting;
          waiting = undefined;
          await current.send("send_in_app_message", {
            conversation_id: id,
            part_id: first,
            text: texts.join("\n"),
          });
        }
      };
      const sendFile = (file: Fields, name: string) =>
        current.send("send_file", {
          conversation_id: id,
          part_id: name,
          url: file.url,
          ...(file.attribution ? { attribution: file.attribution } : null),
        });
      for (const [index, block] of rowsOf(part.blocks).entries()) {
        const name = `${idOf(part.id)}_${index}`;
        /* oxlint-disable no-await-in-loop -- Salesforce shows the messages in the order they arrive. */
        if (block.type === "paragraph") {
          const text = plainText(textOf(block.text) ?? "");
          if (joined && waiting) {
            waiting.texts.push(text);
          } else {
            await flush();
            waiting = { id: name, texts: [text] };
          }
          continue;
        }
        await flush();
        if (block.type === "image" && block.url) {
          await sendFile(block, name);
        }
        const files =
          block.type === "attachmentList" ? rowsOf(block.attachments) : [];
        for (const [position, file] of files.entries()) {
          await sendFile({ url: file.url }, `${name}_${position}`);
        }
        /* oxlint-enable no-await-in-loop */
      }
      await flush();
    },
    /** Every answered ping renews the token. */
    wake() {
      const current = stored();
      if (current) {
        void quietly(current.refresh());
      }
    },
  };
};

export type Salesforce = ReturnType<typeof createSalesforce>;
