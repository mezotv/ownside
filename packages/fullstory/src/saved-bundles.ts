import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { numberOf } from "@ownside/core/values";

import { PageStore, readPage } from "./page-store.js";
import type { SavedPage } from "./page-store.js";
import { isRefusal, retryDelay } from "./server.js";
import type { Server } from "./server.js";

const second = 1000;
const maximumSize = 2_000_000;
/** Give the page time to load before sending what an earlier page left. */
const quietAfterPaint = second;
const longestQuiet = 4 * second;
const resendDelay = 2 * second;
export const earlyKeys = ["_fs_song", "_fs_swan_song"];

/** Resolve when the largest element was drawn and did not change for a second. */
const whenDrawn = async (signal: AbortSignal) => {
  const types: readonly string[] = PerformanceObserver.supportedEntryTypes;
  const { promise, resolve } = Promise.withResolvers<null>();
  const finish = () => resolve(null);
  const last = later(signal, longestQuiet, finish);
  let quiet = last;
  const observer = new PerformanceObserver(() => {
    quiet();
    quiet = later(signal, quietAfterPaint, finish);
  });
  if (types.includes("largest-contentful-paint")) {
    observer.observe({ buffered: true, type: "largest-contentful-paint" });
  }
  signal.addEventListener("abort", finish, { once: true });
  await promise;
  observer.disconnect();
  last();
  quiet();
};

const takeEarly = () =>
  earlyKeys
    .map((key) => {
      const page = readPage(readStorage("localStorage", key));
      writeStorage("localStorage", key, null);
      return page;
    })
    .filter((page) => page !== undefined);

/** Deliver what earlier pages could not send before they closed. */
export class SavedBundles {
  readonly #store = new PageStore("_fs_songs", { limit: maximumSize });
  readonly #server: Server;
  readonly #signal: AbortSignal;
  #cancel: (() => void) | undefined;

  constructor(server: Server, signal: AbortSignal) {
    this.#server = server;
    this.#signal = signal;
    void this.#start();
  }

  /**
   * The page view is over, so what it saves waits for the next one. If the page was not drawn yet,
   * everything is still sent once that happens.
   */
  readonly stop = () => {
    this.#cancel?.();
    this.#cancel = undefined;
  };

  /** Save the rest of this page. If the page stays open, it is sent soon. */
  save(page: SavedPage) {
    this.#store.save(page);
    this.#cancel ??= later(this.#signal, resendDelay, () => {
      this.#cancel = undefined;
      void this.#send();
    });
  }

  /** Send what earlier pages of the visit kept until it was clear that the visitor stays. */
  async deliver(pages: SavedPage[]) {
    for (const page of pages) {
      // oxlint-disable-next-line no-await-in-loop -- The server expects bundles in order.
      await this.#sendPage(page, false);
    }
  }

  async #start() {
    await whenDrawn(this.#signal);
    if (!this.#signal.aborted) {
      await this.#send();
    }
  }

  async #send() {
    const pages = [...this.#store.take().toReversed(), ...takeEarly()];
    for (const page of pages) {
      // oxlint-disable-next-line no-await-in-loop -- The server expects bundles in order.
      await this.#sendPage(page, true);
    }
  }

  async #sendPage(page: SavedPage, tellsDelay: boolean) {
    let time = page.previous;
    for (const index of page.bundles.keys()) {
      // oxlint-disable-next-line no-await-in-loop -- Each bundle names the reply before it.
      const reply = await this.#sendBundle(page, index, {
        previous: time,
        tellsDelay,
      });
      if (!reply) {
        return;
      }
      time = numberOf(reply.BundleTime);
    }
  }

  async #sendBundle(
    { bundles, ids, recorder, savedAt }: SavedPage,
    index: number,
    {
      previous,
      tellsDelay,
    }: { previous: number | undefined; tellsDelay: boolean }
  ) {
    const bundle = bundles[index];
    if (!bundle) {
      return;
    }
    const isLast = tellsDelay && index === bundles.length - 1;
    return await this.#deliver(() =>
      this.#server.bundle(
        {
          ...ids,
          bundle,
          delay: isLast ? Date.now() - savedAt : undefined,
          previous,
        },
        recorder || undefined
      )
    );
  }

  async #deliver(send: () => ReturnType<Server["bundle"]>) {
    for (let failures = 0; !this.#signal.aborted; failures += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Each attempt follows the failure of another.
      const { fields, status } = await send();
      if (status === 200) {
        return fields ?? {};
      }
      if (isRefusal(status)) {
        return;
      }
      const { promise, resolve } = Promise.withResolvers<null>();
      later(this.#signal, retryDelay(failures), () => resolve(null));
      // oxlint-disable-next-line no-await-in-loop -- Attempts must not overlap.
      await promise;
    }
  }
}
