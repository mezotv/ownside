import { pause } from "@ownside/analytics-js/timing";
import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";

/** Endpoints on your own server that keep the identifiers in HTTP cookies. */
export interface CookieServiceOptions {
  /** Milliseconds between two attempts. */
  backoff?: number;
  clearUrl: string;
  /** Milliseconds between two rounds of waiting requests. */
  flushInterval?: number;
  renewUrl: string;
  /** Attempts for each request. */
  retries?: number;
}

const requestOptions = (): RequestInit => ({
  body: JSON.stringify({ sentAt: new Date().toISOString() }),
  credentials: "include",
  headers: {
    Accept: "application/json",
    "Content-Type": "application/json",
  },
  method: "POST",
});

/** Clear the cookies of the page's server once, after consent has ended. */
export const clearServerCookies = ({ clearUrl }: CookieServiceOptions) => {
  const run = async () => {
    await fetch(new URL(clearUrl, location.origin), {
      ...requestOptions(),
      keepalive: true,
    });
  };
  quietly(run(), console.error);
};

/** Asks the page's server to renew or clear its cookies when identifiers change. */
export class CookieService {
  readonly #options: Required<CookieServiceOptions>;
  #requests: string[] = [];
  readonly #signal: AbortSignal;

  constructor(
    {
      backoff = 300,
      clearUrl,
      flushInterval = 1000,
      renewUrl,
      retries = 3,
    }: CookieServiceOptions,
    signal: AbortSignal
  ) {
    const { origin } = location;
    this.#options = {
      backoff,
      clearUrl: new URL(clearUrl, origin).href,
      flushInterval,
      renewUrl: new URL(renewUrl, origin).href,
      retries,
    };
    this.#signal = signal;
  }

  /** Renew the cookies once before any identifier is read. */
  async start() {
    await quietly(this.#send(this.#options.renewUrl), console.error);
    every(this.#signal, this.#options.flushInterval, () => this.flush());
  }

  readonly onStored = (change: "cleared" | "stored") => {
    const { clearUrl, renewUrl } = this.#options;
    this.#requests.push(change === "cleared" ? clearUrl : renewUrl);
  };

  /** Send what waits, one request at a time. */
  async flush() {
    for (
      let address = this.#requests.shift();
      address;
      address = this.#requests.shift()
    ) {
      // oxlint-disable-next-line no-await-in-loop -- The last request has to win.
      await quietly(this.#send(address), console.error);
    }
  }

  async #send(address: string) {
    const { backoff, retries } = this.#options;
    let failure = new Error("The cookie service did not answer");
    for (let left = Math.max(retries, 1); left > 0; left -= 1) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- Each attempt follows a failed one.
        const response = await fetch(address, {
          ...requestOptions(),
          signal: this.#signal,
        });
        if (response.ok) {
          return;
        }
        failure = new Error(
          `Status: ${response.status} ${response.statusText}`
        );
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
      }
      if (this.#signal.aborted) {
        return;
      }
      if (left > 1) {
        // oxlint-disable-next-line no-await-in-loop -- Wait before the next attempt.
        await pause(this.#signal, backoff);
      }
    }
    throw failure;
  }
}
