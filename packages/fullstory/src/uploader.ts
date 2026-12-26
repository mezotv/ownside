import { every, later } from "@ownside/core/client";
import { numberOf } from "@ownside/core/values";

import type { Observation } from "./api-types.js";
import type { Bundle, BundleBuilder } from "./bundle-builder.js";
import type { Dwell } from "./dwell.js";
import type { SavedPage } from "./page-store.js";
import type { SavedBundles } from "./saved-bundles.js";
import { isRefusal, retryDelay } from "./server.js";
import type { PageIds, Server } from "./server.js";

const thriftyInterval = 20_000;
/** After this many characters and bundles the recording continues as another page view. */
const maximumSent = 16_000_000;
const minimumBundles = 16;

export interface UploaderOptions {
  builder: BundleBuilder;
  dwell: Dwell;
  ids: PageIds;
  /** Milliseconds since the visitor did something. */
  idle: () => number;
  interval: number;
  /** A bundle arrived. */
  onBundle: (observation: Observation) => void;
  /** The server refuses more. */
  onRefusal: () => void;
  onTooLarge: () => void;
  saved: SavedBundles;
  server: Server;
  signal: AbortSignal;
  startedAt: number;
}

/** Send bundles one after another, and what is left when the page closes. */
export class Uploader {
  readonly #options: UploaderOptions;
  #bundles: Bundle[] = [];
  #pending: Bundle | undefined;
  #sending = false;
  #failures = 0;
  #retryAt = 0;
  #previous: number | undefined;
  #lastSent = Date.now();
  #lastFull = Date.now();

  constructor(options: UploaderOptions) {
    const { dwell, interval, saved, signal } = options;
    this.#options = options;
    void saved.deliver(dwell.begin());
    later(signal, interval / 2, () => {
      this.#cut(false);
      void this.#upload();
    });
    every(signal, interval, () => {
      const isDue = Date.now() - this.#lastFull >= thriftyInterval;
      this.#lastFull = isDue ? Date.now() : this.#lastFull;
      this.#cut(!isDue);
      void this.#upload();
    });
  }

  /** Send everything now and wait for the replies. */
  async flush() {
    this.#take({ flush: true });
    await this.#upload();
  }

  /** The page may be gone soon. Save what is left and also try to send it. */
  close() {
    const { ids, saved, server } = this.#options;
    this.#take({ flush: true });
    if (this.#keep()) {
      return;
    }
    const bundles = [this.#pending, ...this.#bundles].filter(
      (bundle) => bundle !== undefined
    );
    if (bundles.length === 0) {
      return;
    }
    saved.save(this.#describe(bundles));
    for (const bundle of bundles) {
      server.bundleBeacon({
        ...ids,
        bundle,
        previous: this.#previous ?? 0,
      });
    }
  }

  #describe(bundles: Bundle[]): SavedPage {
    const { ids, server, startedAt } = this.#options;
    return {
      bundles,
      ids,
      previous: this.#previous,
      recorder: server.recorder,
      savedAt: this.#lastSent,
      startedAt,
    };
  }

  #cut(patient: boolean) {
    if (!this.#pending) {
      this.#take({ patient });
    }
  }

  #take(options: { flush?: boolean; patient?: boolean }) {
    const bundle = this.#options.builder.next(options);
    if (bundle) {
      this.#bundles.push(bundle);
    }
  }

  /** Put new bundles away while it is not clear that the visitor stays. */
  #keep() {
    const { dwell } = this.#options;
    if (dwell.waits) {
      if (this.#bundles.length === 0) {
        return true;
      }
      const kept = dwell.keep(this.#describe(this.#bundles));
      if (kept) {
        this.#bundles = [];
      }
      return kept;
    }
    this.#bundles = [
      ...dwell.release().flatMap(({ bundles }) => bundles),
      ...this.#bundles,
    ];
    return false;
  }

  async #upload() {
    if (this.#sending || Date.now() < this.#retryAt) {
      return;
    }
    this.#sending = true;
    let slow = true;
    while (slow && (this.#pending || !this.#keep())) {
      this.#pending ??= this.#bundles.shift();
      if (!this.#pending || this.#options.signal.aborted) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- The server expects bundles in order.
      slow = await this.#send(this.#pending);
    }
    this.#sending = false;
  }

  /** Send a bundle. After a slow reply the next one does not wait for the timer. */
  async #send(bundle: Bundle) {
    const { ids, interval, onRefusal, onTooLarge, server } = this.#options;
    this.#lastSent = Date.now();
    const idle = this.#options.idle();
    const previous = this.#previous ?? 0;
    const { fields, size, status } = await server.bundle({
      ...ids,
      bundle,
      idle,
      previous,
    });
    if (status === 200) {
      this.#options.onBundle({
        clientTime: Date.now(),
        lastActivity: idle,
        orgId: ids.organization,
        pageId: ids.pageId,
        pageStart: ids.pageStart,
        prevBundleTime: previous,
        recHost: server.recorder,
        response: fields,
        seq: bundle.seq,
        sessionId: ids.sessionId,
        size,
        userId: ids.userId,
      });
      this.#pending = undefined;
      this.#failures = 0;
      this.#previous = numberOf(fields?.BundleTime);
      if (size > maximumSent && bundle.seq >= minimumBundles) {
        onTooLarge();
      }
      return Date.now() - this.#lastSent > interval;
    }
    if (isRefusal(status)) {
      onRefusal();
    } else {
      this.#retryAt = this.#lastSent + retryDelay(this.#failures);
      this.#failures += 1;
    }
    return false;
  }
}
