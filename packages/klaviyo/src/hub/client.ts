import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, parseValue } from "@ownside/core/values";

import { camelize } from "../forms/data.js";
import { pageMarket } from "../personal/market.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import { HubError } from "./hub-error.js";
import { readShop, salesforceSite } from "./page.js";
import type { HubSession } from "./session.js";
import { hubClient, previewToken } from "./visitor.js";

const services = {
  app: "https://atlas-app.services.klaviyo.com/api/onsite",
  chat: "https://atlas-web-chat.services.klaviyo.com/api/onsite",
  public: "https://fast.a.klaviyo.com/atlas/api/public",
};
type Service = keyof typeof services;

const snake = (name: string) =>
  name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);
/** Klaviyo expects names in snake case. */
export const snakeCase = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(snakeCase);
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, item]) => [
          snake(name),
          snakeCase(item),
        ])
      )
    : value;
};

interface Call {
  /** Sent as it is when it is a form, and as JSON otherwise. */
  body?: Fields | FormData | Fields[] | undefined;
  headers?: Record<string, string>;
  method?: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
  /** Joins the address behind a question mark. */
  search?: Record<string, string>;
  service?: Service;
  signal?: AbortSignal | undefined;
}

/** Talks to the services of the Customer Hub on behalf of the visitor. */
export class HubClient {
  readonly account: string;
  private readonly session: HubSession;
  private readonly signal: AbortSignal;

  constructor(tracker: Tracker, session: HubSession, signal: AbortSignal) {
    this.account = tracker.account;
    this.session = session;
    this.signal = signal;
  }

  /** What the service learns about the browser and the store. */
  private headers() {
    const { country, locale } = readShop();
    const market = pageMarket().country;
    const entries = [
      ["X-Klaviyo-Company-Id", this.account],
      ["X-Klaviyo-Hub-Preview", previewToken()],
      ["X-Klaviyo-Onsite-Client-Id", hubClient(this.signal)],
      ["X-Klaviyo-SFCC-Site-Id", salesforceSite()],
      ["X-User-Country", market ?? country],
      ["X-User-Locale", locale],
      ["X-User-Timezone", Intl.DateTimeFormat().resolvedOptions().timeZone],
    ] as const;
    return Object.fromEntries(
      entries.flatMap(([name, value]) => (value ? [[name, value]] : []))
    );
  }

  async open(
    path: string,
    {
      body,
      headers,
      method = "GET",
      service = "app",
      search,
      signal,
    }: Call = {}
  ) {
    this.signal.throwIfAborted();
    const isForm = body instanceof FormData;
    const init: RequestInit = {
      headers: {
        ...(service !== "public" && this.headers()),
        ...(body && !isForm && { "Content-Type": "application/json" }),
        ...headers,
      },
      method,
      signal: signal ? AbortSignal.any([signal, this.signal]) : this.signal,
    };
    if (body) {
      init.body = isForm ? body : JSON.stringify(body);
    }
    const query = new URLSearchParams(search);
    const response = await fetch(
      `${services[service]}/${path}${query.size > 0 ? `?${query}` : ""}`,
      init
    );
    if (!response.ok) {
      throw new HubError(
        response.status,
        await readReply(response),
        Number(response.headers.get("Retry-After")) || undefined
      );
    }
    return response;
  }

  /** A request that names nobody. */
  async ask(path: string, call?: Call): Promise<Value> {
    const response = await this.open(path, call);
    return camelize(parseValue(await readReply(response)));
  }

  /** A request that tells who the visitor is, when the visitor is logged in. */
  async openAsVisitor(path: string, call: Call = {}) {
    const { token } = this.session;
    try {
      return await this.open(path, {
        ...call,
        headers: {
          ...call.headers,
          ...(token && { Authorization: `Bearer ${token}` }),
        },
      });
    } catch (error) {
      if (error instanceof HubError && error.status === 401) {
        this.session.expire();
      }
      throw error;
    }
  }

  async askAsVisitor(path: string, call?: Call): Promise<Value> {
    const response = await this.openAsVisitor(path, call);
    return camelize(parseValue(await readReply(response)));
  }

  /** A request of a customer who is logged in. The chat answers guests too. */
  async askAsMember(path: string, call: Call = {}): Promise<Value> {
    if (!this.session.token && call.service !== "chat") {
      throw new HubError(401, "unauthorized");
    }
    return await this.askAsVisitor(path, call);
  }

  /** A request of a visitor whom Klaviyo recognizes from an email or text. */
  askAsRecognized(path: string, call: Call = {}): Promise<Value> {
    return this.ask(path, {
      ...call,
      headers: {
        ...call.headers,
        "x-klaviyo-fingerprint": this.session.fingerprint ?? "",
      },
    });
  }

  /**
   * Read what belongs to the visitor. A recognized visitor has the same data at an
   * address of its own. A guest has nothing.
   */
  async mine(path: string, call?: Call): Promise<Value> {
    if (this.session.token) {
      return await this.askAsMember(path, call);
    }
    const [name = "", ...rest] = path.replace(/\?.*$/u, "").split("/");
    return this.session.fingerprint
      ? await this.askAsRecognized(
          [name, this.account, ...rest, "identified"].join("/"),
          call
        )
      : undefined;
  }

  /** Read what follows at an address that the service gave, if it is its own. */
  async follow(address: string, signal: AbortSignal): Promise<Value> {
    const root = `${services.app}/`;
    const path = new URL(address, root).href;
    if (!path.startsWith(root)) {
      throw new HubError(0, "Expected an address of the Customer Hub");
    }
    const { fingerprint, token } = this.session;
    const call = { signal };
    return token || !fingerprint
      ? await this.askAsMember(path.slice(root.length), call)
      : await this.askAsRecognized(path.slice(root.length), call);
  }

  /** Whether an app of the merchant is connected, and which one. */
  async appStatus(type: "loyalty" | "subscription" | "wismo") {
    return fieldsOf(
      await this.ask(
        `company-apps/${this.account}/type/status?integration_type=${type}`
      )
    );
  }
}
