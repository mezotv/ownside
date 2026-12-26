import { fieldsOf, isNumber, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { pause } from "./bus.js";
import type { ActivityEvent } from "./events.js";
import type { Hub } from "./hub.js";
import { readSaved, saved } from "./keys.js";
import { phoenixSocket } from "./phoenix.js";
import { release } from "./settings.js";

export interface Message {
  events: ActivityEvent[];
  groupId: string | null;
  groupProperties: Fields | null;
  properties: Fields;
  trigger: boolean;
}

const retryDelays = [100, 250, 500, 1000, 2000];
const denials = new Set(["access forbidden", "unauthorized"]);
const addressNames = new Set(["_currentPageUrl", "_lastPageUrl", "url"]);

const withoutQuery = (values: Fields) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]): [string, Value] => [
      key,
      addressNames.has(key) && isText(value) ? value.split("?")[0] : value,
    ])
  );

/** Send activity over Appcues' socket and pass its answers on. */
export const createTransport = (hub: Hub) => {
  const { signal, site } = hub;
  const socket = phoenixSocket(signal, `wss://${site.apiHost}/v1/socket`);
  const channel = () => `sdk:${site.accountId}:${String(hub.userId())}`;
  const parameters = (): Fields => {
    const { userIdSignature } = site.page();
    const format = site.flags.gates?.responseFormatV2Enabled ? "v2" : "v1";
    return userIdSignature === undefined || userIdSignature === null
      ? { response_format: format }
      : { response_format: format, token: userIdSignature };
  };

  const connect = async (name: string) => {
    if (!(await socket.connect())) {
      return "failed";
    }
    const answer = await socket.join(name, parameters);
    if (answer.status === "ok") {
      return "joined";
    }
    const reason =
      answer.status === "error" ? String(answer.response.reason) : "";
    if (denials.has(reason)) {
      return "denied";
    }
    return "failed";
  };
  /** Connect, and try again a few times after a failure. */
  const open = async (name: string) => {
    if (socket.isJoined(name)) {
      return true;
    }
    let result = await connect(name);
    for (const delay of retryDelays) {
      if (result !== "failed" || signal.aborted) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- Each attempt waits for the previous one.
      await pause(signal, delay);
      // oxlint-disable-next-line no-await-in-loop -- Each attempt waits for the previous one.
      result = await connect(name);
    }
    return result === "joined";
  };

  const wait = async (
    name: string,
    kind: string,
    payload: Fields,
    requestId: string | null
  ) => {
    const answer = await socket.push(name, kind, payload);
    if (signal.aborted) {
      return;
    }
    if (answer.status === "timeout") {
      hub.notices.timeout.emit(requestId ?? "");
    } else {
      hub.notices.answer.emit({
        request_id: requestId,
        type: kind,
        ...answer.response,
        ...(answer.status === "error" ? { status: "error" } : null),
      });
    }
  };

  const describe = (event: ActivityEvent, context: Fields): Fields => {
    const attributes: Fields = {
      ...event.attributes,
      _identity: hub.state.user,
      sessionId: hub.sessionId(),
    };
    return { ...event, attributes, context };
  };
  const strip = (message: Fields): Fields => {
    if (site.flags.stripQueryParams !== true) {
      return message;
    }
    const events = listOf(message.events).map((item): Fields => {
      const event = fieldsOf(item);
      const attributes = fieldsOf(event.attributes);
      return {
        ...event,
        attributes: {
          ...withoutQuery(attributes),
          _identity: withoutQuery(fieldsOf(attributes._identity)),
        },
        context: withoutQuery(fieldsOf(event.context)),
      };
    });
    const profile = withoutQuery(fieldsOf(message.profile_update));
    return { ...message, events, profile_update: profile };
  };

  return {
    /** Send measurements without waiting for an answer. */
    measure(payload: Fields) {
      const name = channel();
      if (socket.isJoined(name) && Object.values(payload).some(isNumber)) {
        socket.tell(name, "sdk_metrics", payload);
      }
    },
    /** Send what `clickstream.ts` has recorded. */
    async record(events: ActivityEvent[]) {
      const name = channel();
      if (!(await open(name)) || signal.aborted) {
        return;
      }
      const context = { sdk_version: release, url: location.href };
      socket.tell(
        name,
        "event",
        strip({
          account_id: site.accountId,
          context,
          events: events.map((event) => ({ ...event })),
          group_id: readSaved(saved.group),
          group_update: {},
          profile_update: {},
          request_id: null,
          session_id: hub.sessionId(),
          source: "web",
          user_id: hub.state.user.userId,
        })
      );
    },
    /** Search the articles that a launchpad links to. */
    async search(payload: Fields) {
      const name = channel();
      if (await open(name)) {
        await wait(name, "launchpad_kb_search", payload, null);
      }
    },
    /** Return whether the message left the page. */
    async send({
      events,
      groupId,
      groupProperties,
      properties,
      trigger,
    }: Message) {
      const name = channel();
      if (!(await open(name)) || signal.aborted) {
        return false;
      }
      const context = { sdk_version: release, url: location.href };
      const requestId = trigger ? crypto.randomUUID() : null;
      const userId = hub.userId();
      void wait(
        name,
        "event",
        strip({
          account_id: site.accountId,
          context,
          events: events.map((event) => describe(event, context)),
          group_id: groupId,
          group_update: groupProperties,
          profile_update: properties,
          request_id: requestId,
          session_id: hub.sessionId(),
          source: "web",
          user_id: hub.state.user.userId,
        }),
        requestId
      );
      if (requestId) {
        const view = events.find(({ name: kind }) =>
          kind.endsWith("page_view")
        );
        const url = view?.attributes.url;
        hub.notices.request.emit({
          requestId,
          url: isText(url) ? url : undefined,
          userId: String(userId),
        });
      }
      return true;
    },
  };
};
export type Transport = ReturnType<typeof createTransport>;
