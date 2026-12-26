import type { Value } from "@ownside/analytics-js/values";

import type { Session } from "./session.js";
import type { Environment } from "./types.js";
import type { Visitor } from "./visitor.js";

export interface MessageReply {
  data?: Value;
  headers: Headers;
  status: number;
}

type Service = "engine" | "queue" | "realtime" | "renderer";
/** Hosts of Customer.io. The development hosts serve its own staff. */
const hosts: Record<Environment, Record<Service, string>> = {
  dev: {
    engine: "https://engine.api.dev.gist.build",
    queue: "https://consumer.cloud.dev.gist.build",
    realtime: "https://realtime.cloud.dev.gist.build",
    renderer: "https://renderer.gist.build",
  },
  local: {
    engine: "http://engine.api.local.gist.build:82",
    queue: "http://localhost:3010",
    realtime: "http://localhost:3009",
    renderer: "http://localhost:9998",
  },
  prod: {
    engine: "https://engine.api.gist.build",
    queue: "https://consumer.cloud.gist.build",
    realtime: "https://realtime.cloud.gist.build",
    renderer: "https://renderer.gist.build",
  },
};
const rendererVersion = "/3.0";
const rendererOrigin = "https://code.gist.build";
const requestLimit = 5000;

const withoutSlash = (address: string) => address.replace(/\/+$/u, "");
const parseWebAddress = (address: string | undefined) => {
  if (!address || !URL.canParse(address, location.href)) {
    return;
  }
  const url = new URL(address, location.href);
  return /^https?:$/u.test(url.protocol) ? url : undefined;
};

/** Requests to the message service, with the visitor in the headers. */
export class MessageApi {
  readonly #session: Session;
  readonly #visitor: Visitor;

  constructor(session: Session, visitor: Visitor) {
    this.#session = session;
    this.#visitor = visitor;
  }

  get #environment(): Environment {
    return this.#session.config.env ?? "prod";
  }

  get engine() {
    return hosts[this.#environment].engine;
  }

  #host(service: "queue" | "realtime") {
    const own = this.#session.config.endpoints?.[service];
    return own ? withoutSlash(own) : hosts[this.#environment][service];
  }

  get #versionPath() {
    return this.#environment === "local" ? "" : rendererVersion;
  }

  get #ownRenderer() {
    return this.#session.config.endpoints?.renderer;
  }

  /** The page that draws one message in a frame. */
  get renderer() {
    const own = this.#ownRenderer;
    const base = own
      ? withoutSlash(parseWebAddress(own)?.href ?? own)
      : hosts[this.#environment].renderer;
    const page = `${base}${this.#versionPath}/index.html`;
    return crossOriginIsolated ? `${page}?coi=1` : page;
  }

  /** Messages from other origins do not come from the renderer. */
  get trustedOrigin() {
    const own = parseWebAddress(this.#ownRenderer)?.origin;
    return (
      own ??
      (this.#environment === "local" ? hosts.local.renderer : rendererOrigin)
    );
  }

  /** Warn about a proxy whose address cannot work or is not safe. */
  checkRenderer() {
    const own = this.#ownRenderer;
    if (!own) {
      return;
    }
    const url = parseWebAddress(own);
    if (!url) {
      console.warn(
        `Gist: endpoints.renderer "${own}" is not an http(s) address, so messages cannot show.`
      );
      return;
    }
    if (url.origin === location.origin) {
      console.warn(
        "Gist: endpoints.renderer has the origin of this page, so message content can read its cookies and storage. Use another subdomain."
      );
    }
    const version = this.#versionPath;
    if (version && withoutSlash(url.pathname).endsWith(version)) {
      console.warn(
        `Gist: leave ${version} out of endpoints.renderer. The client adds it.`
      );
    }
  }

  /** Address of the live queue, or null without a visitor. */
  stream(sessionId: string) {
    const user = this.#visitor.encodedUser;
    return user === null
      ? null
      : `${this.#host("realtime")}/api/v3/sse?userToken=${user}&siteId=${this.#session.config.siteId}&sessionId=${sessionId}&platform=web`;
  }

  /** Send a request. No reply means that the network failed. */
  async send(
    path: string,
    {
      body,
      headers,
      method = "GET",
    }: {
      body?: object;
      headers?: Record<string, string>;
      method?: string;
    } = {}
  ): Promise<MessageReply | undefined> {
    const { config, signal } = this.#session;
    const { encodedUser, jwt } = this.#visitor;
    const init: RequestInit = {
      headers: {
        "X-CIO-Client-Platform": "web",
        "X-CIO-Site-Id": config.siteId,
        ...(encodedUser !== null && {
          "X-Gist-Encoded-User-Token": encodedUser,
        }),
        ...(jwt !== null && { "X-CIO-User-JWT": jwt }),
        ...(body && { "Content-Type": "application/json" }),
        ...headers,
      },
      method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(requestLimit)]),
    };
    if (body) {
      init.body = JSON.stringify(body);
    }
    try {
      const response = await fetch(this.#host("queue") + path, init);
      const text = await response.text();
      const reply = { headers: response.headers, status: response.status };
      const isJson = response.headers
        .get("content-type")
        ?.includes("application/json");
      if (!isJson || !text) {
        return { ...reply, data: text };
      }
      // SAFETY: JSON text parses to JSON data, and readers check the fields.
      return { ...reply, data: JSON.parse(text) as Value };
    } catch (error) {
      this.#session.log(`Request failed: ${path} ${String(error)}`);
      return undefined;
    }
  }
}

export const isDelivered = (reply: MessageReply | undefined) =>
  Boolean(reply && reply.status >= 200 && reply.status < 300);
