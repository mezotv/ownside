import { pendingWork } from "@ownside/core/client";
import { replyText } from "@ownside/core/request";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, parseValue } from "@ownside/core/values";

import type { Run } from "./run.js";
import type { Settings } from "./settings.js";
import { cacheKey, isSameProduct, queryOf } from "./text.js";

/** The longest answer that PX reads, in bytes. */
const longest = 5_242_880;

export interface RequestOptions {
  body?: Value;
  /** Settings, identities and batches use the timeout for critical requests. */
  isCritical?: boolean;
  headers?: Record<string, string>;
  isJson?: boolean;
  method?: "GET" | "POST" | "PUT";
  /** Hears the status and the text of an answer that failed. */
  onStatus?: (status: number, text: string) => void;
  parameters?: Fields;
}

/** Sends requests of PX and reads the JSON that comes back. */
export class Transport {
  readonly #settings: Settings;
  readonly #run: Run;
  readonly #work = pendingWork();
  /** The product whose answers count. */
  product: string;
  constructor(product: string, settings: Settings, run: Run) {
    this.product = product;
    this.#settings = settings;
    this.#run = run;
  }
  /** Read an answer. Undefined means that the request failed. */
  async read(address: string, options: RequestOptions = {}) {
    const text = await this.readText(address, options);
    return text === undefined ? undefined : { value: parseValue(text) };
  }
  /**
   * Read an answer that is not JSON, such as a picture. A refusal stops requests and
   * drops their answers, also when the visitor grants again before they arrive.
   */
  async readText(address: string, options: RequestOptions = {}) {
    const { signal: run } = this.#run;
    if (run.aborted) {
      return;
    }
    const {
      body,
      isCritical = false,
      headers,
      isJson = false,
      method = body ? "POST" : "GET",
      onStatus,
      parameters,
    } = options;
    const limit = this.#settings.number(
      isCritical ? "requestTimeoutCritical" : "requestTimeoutDefault"
    );
    try {
      const response = await fetch(
        parameters ? `${address}?${queryOf(parameters)}` : address,
        {
          body: body ? JSON.stringify(body) : null,
          credentials: "omit",
          method,
          signal: limit > 0 ? AbortSignal.timeout(limit) : null,
          ...(isJson && {
            headers: { "Content-Type": "application/json;charset=UTF-8" },
          }),
          ...(headers && { headers }),
        }
      );
      if (!response.ok) {
        const reason = onStatus && (await replyText(response, longest, run));
        if (reason !== undefined && !run.aborted) {
          onStatus?.(response.status, reason);
        }
        return;
      }
      return await replyText(response, longest, run);
    } catch {
      // The page keeps working while PX is unreachable.
    }
  }
  /** Whether an answer is for this product, on any of its channels. */
  #isForUs(product: Value) {
    return (
      !isPresent(product) ||
      isSameProduct(String(product), this.product) ||
      this.#settings.is("crossProductEngagement")
    );
  }
  /** Send a request and handle its answer, unless the page has moved on. */
  send(
    address: string,
    options: RequestOptions = {},
    onAnswer?: (answer: Fields) => void,
    onFailure?: () => void
  ) {
    const { signal: run } = this.#run;
    const work = async () => {
      const answer = await this.read(address, options);
      if (run.aborted) {
        return;
      }
      if (!answer) {
        onFailure?.();
        return;
      }
      const fields = fieldsOf(answer.value);
      if (this.#isForUs(fields.p)) {
        onAnswer?.(fields);
      }
    };
    void this.#work.track(work());
  }
  /** Count work that ends in a request, so that `settled` waits for it. */
  track(work: Promise<void>) {
    return this.#work.track(work);
  }
  settled() {
    return this.#work.settled();
  }
}

/** Send a JSON body that must survive the end of the page. */
export const sendLast = (address: string, body: Fields) => {
  navigator.sendBeacon(
    address,
    new Blob([JSON.stringify(body)], { type: "application/json" })
  );
};
export const withCacheKey = (parameters: Fields): Fields => ({
  ...parameters,
  cb: cacheKey(),
});
