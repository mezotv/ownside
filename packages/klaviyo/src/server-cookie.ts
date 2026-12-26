import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { parseFields, textOf } from "@ownside/core/values";

import { reportMetrics } from "./api.js";
import { readReply } from "./replies.js";

export interface ServerCookieOptions {
  /** The host on your own domain that serves Klaviyo's cookie. */
  hostname: string;
  /** Set this when your own server, rather than a CNAME record, answers. */
  selfHosted?: boolean;
}

/** Keep the visitor's token in a cookie that a server on the site's domain sets. */
export class ServerCookie {
  private blocked = 0;
  private readonly company: string;
  private readonly options: ServerCookieOptions;
  private readonly origin: string;
  private readonly signal: AbortSignal;

  constructor(
    options: ServerCookieOptions,
    company: string,
    signal: AbortSignal
  ) {
    this.company = company;
    this.options = options;
    this.origin = `https://${options.hostname}`;
    this.signal = signal;
    document.addEventListener(
      "securitypolicyviolation",
      ({ blockedURI, disposition }) => {
        if (
          disposition === "enforce" &&
          new URL(blockedURI, location.href).origin === this.origin
        ) {
          this.blocked += 1;
        }
      },
      { signal }
    );
  }

  private report(name: string, started?: number) {
    const metric = this.options.selfHosted ? `${name}SelfHosted` : name;
    const details = { hostname: this.options.hostname };
    const latency = this.options.selfHosted
      ? `${name}LatencyMsSelfHosted`
      : `${name}LatencyMs`;
    void reportMetrics(this.signal, this.company, "server-side-cookies", [
      { event_details: details, log_to_statsd: true, metric },
      ...(started === undefined
        ? []
        : [
            {
              event_details: details,
              log_to_statsd: true,
              metric: latency,
              statsd_info: {
                type: "timer",
                value: Math.round(performance.now() - started),
              },
            },
          ]),
    ]);
  }

  // The policy violation event follows the failed request.
  private reportFailure(name: string) {
    later(this.signal, 0, () => {
      const isBlocked = this.blocked > 0;
      this.blocked -= Number(isBlocked);
      this.report(`${name}${isBlocked ? "CspBlocked" : ""}Error`);
    });
  }

  private call(query = "") {
    return fetch(`${this.origin}/klaviyo-ssc/init${query}`, {
      credentials: "include",
      signal: this.signal,
    });
  }

  /** Store the current token in the server's cookie. */
  async seed(token: string) {
    const started = performance.now();
    try {
      const response = await this.call(
        `?exchange_id=${encodeURIComponent(token)}`
      );
      if (response.headers.get("X-Klaviyo-SSC-Seed") === "refused") {
        this.report("sscSeedRefused");
      } else if (response.ok) {
        this.report("sscSeedSuccess", started);
      }
    } catch {
      this.reportFailure("sscSeed");
    }
  }

  /** Read the token back when the browser has lost its own cookie. */
  async restore() {
    const started = performance.now();
    try {
      const response = await this.call();
      const reply: Fields | undefined = parseFields(await readReply(response));
      const token = textOf(reply?.id);
      this.report(token ? "sscRehydrateSuccess" : "sscRehydrateNoop", started);
      return token;
    } catch {
      this.reportFailure("sscRehydrate");
    }
  }
}
