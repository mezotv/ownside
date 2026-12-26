import type { BrowserFeatures } from "./browser-features.js";
import type { ConsentState } from "./consent-state.js";
import type { Page } from "./page.js";
import type { Settings } from "./settings.js";
import type { Done, SendResult } from "./types.js";

const formType = "application/x-www-form-urlencoded; charset=UTF-8";
const firstGap = 800;
const step = 50;
const bulkSize = 50;
const longest = 2000;

interface Held {
  done?: Done | undefined;
  request: string | string[];
}
interface Delivery {
  body: string;
  bulk: boolean;
  done?: Done | undefined;
}

const chunks = (requests: string[]) =>
  Array.from({ length: Math.ceil(requests.length / bulkSize) }, (_, index) =>
    requests.slice(index * bulkSize, (index + 1) * bulkSize)
  );

/** Send tracking requests, or hold them until consent and client hints arrive. */
export class Sender {
  readonly #consent: ConsentState;
  readonly #features: BrowserFeatures;
  readonly #page: Page;
  readonly #settings: Settings;
  readonly #sent: () => void;
  #heldForConsent: Held[] = [];
  #heldForHints: Held[] = [];
  #nextFree: number | undefined;
  /** Counts withdrawals. Delayed work from before the last one is dropped. */
  #withdrawals = 0;
  started = false;
  lastRequest: number | undefined;

  constructor(
    page: Page,
    settings: Settings,
    consent: ConsentState,
    features: BrowserFeatures,
    sent: () => void
  ) {
    this.#page = page;
    this.#settings = settings;
    this.#consent = consent;
    this.#features = features;
    this.#sent = sent;
  }

  get #waitsForHints() {
    return this.#settings.detectFeatures && this.#features.waiting;
  }

  /** Run work later, unless the visitor withdraws consent first. */
  #later(delay: number, task: () => void) {
    const withdrawals = this.#withdrawals;
    this.#page.later(delay, () => {
      if (withdrawals === this.#withdrawals && this.#consent.given) {
        task();
      }
    });
  }

  /** Two first requests at the same time could create two visitors. */
  #schedule(task: () => void) {
    const now = Date.now();
    this.lastRequest = now;
    if (
      this.#nextFree !== undefined &&
      now < this.#nextFree &&
      !this.#page.unloading
    ) {
      this.#later(this.#nextFree - now, task);
      this.#nextFree += step;
      return;
    }
    this.#nextFree ??= now + firstGap;
    task();
  }

  #address(request: string) {
    const { trackerUrl } = this.#settings;
    return `${trackerUrl}${trackerUrl.includes("?") ? "&" : "?"}${request}`;
  }

  #finish(
    { body, done }: Delivery,
    result: Omit<SendResult, "request" | "trackerUrl">
  ) {
    done?.({
      request: body,
      trackerUrl: this.#settings.trackerUrl,
      ...result,
    });
  }

  #closeCheckWindow() {
    if (this.#page.installCheck) {
      window.close();
    }
  }

  #needsPost({ body, bulk }: Delivery) {
    return bulk || this.#settings.method === "POST" || body.length > longest;
  }

  #beacon(delivery: Delivery) {
    const inBody = this.#needsPost(delivery);
    let success = false;
    try {
      success = navigator.sendBeacon(
        inBody ? this.#settings.trackerUrl : this.#address(delivery.body),
        new Blob(inBody ? [delivery.body] : [], { type: formType })
      );
    } catch {
      return false;
    }
    if (success) {
      this.#finish(delivery, { isSendBeacon: true, success });
    }
    this.#closeCheckWindow();
    return success;
  }

  async #get(delivery: Delivery) {
    const body = delivery.body.replace("send_image=0", "send_image=1");
    let success = true;
    try {
      const request = fetch(this.#address(body), {
        credentials: "include",
        keepalive: true,
        mode: "no-cors",
      });
      this.#closeCheckWindow();
      await request;
    } catch {
      success = false;
    }
    if (!this.#page.signal.aborted) {
      this.#finish({ ...delivery, body }, { success });
    }
  }

  #recover(delivery: Delivery, xhr?: XMLHttpRequest) {
    if (!this.#consent.given) {
      return;
    }
    if (this.#page.unloading && this.#beacon(delivery)) {
      return;
    }
    if (delivery.bulk) {
      this.#finish(delivery, { success: false, ...(xhr && { xhr }) });
    } else {
      void this.#get(delivery);
    }
  }

  #post(delivery: Delivery) {
    if (this.#page.unloading && this.#beacon(delivery)) {
      return;
    }
    const withdrawals = this.#withdrawals;
    const recover = (xhr?: XMLHttpRequest) => {
      if (withdrawals === this.#withdrawals) {
        this.#recover(delivery, xhr);
      }
    };
    this.#later(step, () => {
      if (this.#page.unloading && this.#beacon(delivery)) {
        return;
      }
      const xhr = new XMLHttpRequest();
      try {
        xhr.open("POST", this.#settings.trackerUrl, true);
        xhr.addEventListener(
          "loadend",
          () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              this.#finish(delivery, { success: true, xhr });
            } else {
              recover(xhr);
            }
          },
          { signal: this.#page.signal }
        );
        xhr.setRequestHeader("Content-Type", this.#settings.contentType);
        xhr.withCredentials = true;
        xhr.send(delivery.body);
      } catch {
        recover();
      }
      this.#closeCheckWindow();
    });
  }

  #deliver(delivery: Delivery) {
    if (this.#settings.beacon && this.#beacon(delivery)) {
      return;
    }
    if (this.#needsPost(delivery)) {
      this.#post(delivery);
    } else {
      void this.#get(delivery);
    }
  }

  #mark(request: string) {
    return `${request}${this.#consent.confirmed ? "&consent=1" : ""}${this.#features.suffix()}`;
  }

  send(request: string, done?: Done) {
    if (this.#page.signal.aborted) {
      return;
    }
    this.#consent.refresh();
    if (!this.#consent.given) {
      this.#heldForConsent.push({ done, request });
      return;
    }
    if (this.#waitsForHints) {
      this.#heldForHints.push({ done, request });
      return;
    }
    this.started = true;
    if (!this.#settings.doNotTrack && request) {
      const body = this.#mark(request);
      this.#schedule(() => this.#deliver({ body, bulk: false, done }));
    }
    this.#sent();
  }

  sendAll(requests: string[]) {
    if (
      this.#page.signal.aborted ||
      this.#settings.doNotTrack ||
      requests.length === 0
    ) {
      return;
    }
    this.#consent.refresh();
    if (this.#waitsForHints) {
      this.#heldForHints.push({ request: requests });
      return;
    }
    if (!this.#consent.given) {
      this.#heldForConsent.push({ request: requests });
      return;
    }
    this.started = true;
    this.#schedule(() => {
      for (const group of chunks(requests)) {
        const list = group.map((request) => `"?${this.#mark(request)}"`);
        this.#deliver({
          body: `{"requests":[${list.join(",")}],"send_image":0}`,
          bulk: true,
        });
      }
    });
  }

  #release(held: Held[]) {
    for (const { done, request } of held) {
      if (Array.isArray(request)) {
        this.sendAll(request);
      } else {
        this.send(request, done);
      }
    }
  }

  releaseForConsent() {
    const held = this.#heldForConsent;
    this.#heldForConsent = [];
    this.#release(held);
  }

  releaseForHints() {
    const held = this.#heldForHints;
    this.#heldForHints = [];
    this.#release(held);
  }

  /** Drop what waits for its turn, for client hints or for another try. */
  cancelWaiting() {
    this.#withdrawals += 1;
    this.#heldForHints = [];
  }

  /** A new page view replaces what earlier views could not send. */
  forgetHeld() {
    this.#heldForConsent = [];
  }
}
