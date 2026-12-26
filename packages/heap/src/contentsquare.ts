import { every, later } from "@ownside/core/client";
import { fieldsOf, isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import type { ContentsquareCommand, Host } from "./host.js";
import type { Message, MessageType } from "./messages.js";

const longestWait = 2000;
const page = (): Host => window;
const push = (command: ContentsquareCommand) => page()._uxa?.push?.(command);
const withProperties = (pageview: Value, properties: Fields): Fields => {
  const facts = fieldsOf(pageview);
  return {
    ...facts,
    properties: { ...fieldsOf(facts.properties), ...properties },
  };
};
const withVariables = (message: Message, properties: Fields): Message => {
  const { data, type } = message;
  const change = (session: Value) => ({
    ...fieldsOf(session),
    initial_pageview_info: withProperties(
      fieldsOf(session).initial_pageview_info,
      properties
    ),
  });
  if (type === "meta_user") {
    const user = fieldsOf(data.user);
    const initial = change(user.initial_session_info);
    return {
      ...message,
      data: { ...data, user: { ...user, initial_session_info: initial } },
    };
  }
  return {
    ...message,
    data:
      type === "meta_session"
        ? { ...data, session_info: change(data.session_info) }
        : {
            ...data,
            pageview_info: withProperties(data.pageview_info, properties),
          },
  };
};
const variables = (context: Value) => {
  const entries = Object.values(fieldsOf(fieldsOf(context).customVariables));
  return Object.fromEntries(
    entries.flatMap((entry) =>
      Array.isArray(entry) && entry[0] ? [[String(entry[0]), entry[1]]] : []
    )
  );
};

/** Tell Contentsquare about the first page and this one. */
const announce = (messages: readonly Message[]) => {
  const find = (type: MessageType) =>
    messages.find((message) => message.type === type)?.data;
  const session = fieldsOf(find("meta_session")?.session_info);
  const first = fieldsOf(fieldsOf(session.initial_pageview_info).url);
  const url = fieldsOf(fieldsOf(find("meta_pageview")?.pageview_info).url);
  push([
    "sendHeapContext",
    {
      hpd: url.domain,
      hph: url.hash,
      hpp: url.path,
      hps: url.query,
      hrfs: session.referrer,
      hsd: first.domain,
      hsh: first.hash,
      hsp: first.path,
      hss: first.query,
    },
  ]);
};

/** Keeps Heap and a Contentsquare tag on the same page in step. */
export class ContentsquareLink {
  readonly #engine: Engine;
  #hasStarted = false;
  constructor(engine: Engine) {
    this.#engine = engine;
  }

  get #status() {
    return this.#engine.settings.csSettings?.heapTagStatus;
  }
  /** Contentsquare loaded Heap and sets the rules for privacy. */
  get isHost() {
    return this.#status === "cs_sideloads_heap";
  }
  get isLinked() {
    return this.isHost || this.#status === "heap_sideloads_cs";
  }
  /** Heap decides when Contentsquare starts sessions and page views. */
  get isDriven() {
    return (
      this.#status === "heap_sideloads_cs" || this.#status === "heap_drives_cs"
    );
  }
  extendSession() {
    if (this.isDriven) {
      push(["extendSessionV2"]);
    }
  }
  /** Names of attributes that Contentsquare marks as personal. */
  sensitiveAttributes(element: Element): string[] {
    const { Sensitive } = page().UXAnalytics ?? {};
    const found = this.isLinked
      ? Sensitive?.getSensitiveAttributes?.(element)
      : undefined;
    return (found ?? []).map(({ name }) => name);
  }
  isSensitive(element: Element) {
    const { Sensitive } = page().UXAnalytics ?? {};
    return this.isLinked && Boolean(Sensitive?.isNodeSensitive?.(element));
  }
  isEncrypted(element: Element) {
    const { firstChild } = element;
    const { Encryption } = page().UXAnalytics ?? {};
    return (
      this.isLinked &&
      firstChild !== null &&
      Boolean(Encryption?.shouldEncrypt?.(firstChild))
    );
  }
  /** Exchange details with Contentsquare before the first messages leave. */
  async handshake(messages: Message[]) {
    if (!this.isLinked || page().CS_TAG_NO_BOOT) {
      return messages;
    }
    announce(messages);
    if (this.#hasStarted) {
      this.#follow(messages);
    } else {
      push(["startDataCollection"]);
    }
    const context = await this.#pageContext();
    this.#hasStarted = true;
    const properties = variables(context);
    if (Object.keys(properties).length === 0) {
      return messages;
    }
    const { visitor } = this.#engine;
    visitor.setPageProperties({ ...visitor.pageProperties, ...properties });
    return messages.map((message) => withVariables(message, properties));
  }

  #follow(messages: readonly Message[]) {
    const types = new Set(messages.map(({ type }) => type));
    if (types.has("meta_user")) {
      push(["session:start:newVisitor"]);
    } else if (!this.isDriven) {
      return;
    }
    if (types.has("meta_user")) {
      return;
    }
    if (types.has("meta_session")) {
      push(["clearSession"]);
      return;
    }
    const pageview = messages.find(({ type }) => type === "meta_pageview");
    const { path } = fieldsOf(fieldsOf(pageview?.data.pageview_info).url);
    push(path ? ["trackPageview", path] : ["trackPageview"]);
  }
  /** Wait for the page view of Contentsquare, but not longer than two seconds. */
  async #pageContext(): Promise<Value> {
    if (page().CS_TAG_NO_BOOT) {
      return null;
    }
    const { promise, resolve } = Promise.withResolvers<Value>();
    const { signal } = this.#engine;
    const cancelLimit = later(signal, longestWait, () => {
      this.#engine.logger.warn("Heap: Contentsquare did not answer in time");
      resolve(null);
    });
    const cancelCheck = every(signal, 100, () => {
      if (page().CS_TAG_NO_BOOT) {
        resolve(null);
      }
    });
    push([
      "afterPageView",
      (context) => {
        if (isPresent(context) && isFields(context)) {
          resolve(context);
        }
      },
    ]);
    const context = await promise;
    cancelLimit();
    cancelCheck();
    return context;
  }
}
