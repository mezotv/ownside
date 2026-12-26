import { readPair } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import { PageStore } from "./page-store.js";
import type { SavedPage } from "./page-store.js";
import type { PageIds } from "./server.js";

const second = 1000;
const longestDwell = 10;
export const passedKey = "_fs_dwell_passed";

/** Keep the first bundles of a visit in the browser until the visitor stayed for a while. */
export class Dwell {
  readonly #store: PageStore;
  readonly #ids: PageIds;
  readonly #cookies: Cookies;
  readonly #duration: number;
  readonly #started = performance.now();
  #passed = false;
  #holds = false;

  constructor(ids: PageIds, cookies: Cookies, seconds: number) {
    this.#store = new PageStore(`_fs_bundle:${ids.organization}`, {
      isShort: true,
    });
    this.#ids = ids;
    this.#cookies = cookies;
    this.#duration = Math.min(seconds, longestDwell) * second;
  }

  /** A page that continues a visit also sends what the pages before it kept. */
  begin() {
    if (this.#ids.isNewSession || this.#duration === 0) {
      return [];
    }
    const pages = this.#take(false);
    this.#cookies.write(passedKey, passedKey, this.#ids.sessionId, "");
    return pages;
  }

  get waits() {
    const { cookie, stored } = readPair(passedKey, passedKey);
    this.#passed ||=
      !this.#ids.isNewSession ||
      this.#duration === 0 ||
      performance.now() - this.#started > this.#duration ||
      (cookie || stored) === this.#ids.sessionId;
    return !this.#passed;
  }

  /** Without storage there is nothing to wait with. */
  keep(page: SavedPage) {
    const kept = this.#store.save(page);
    this.#holds ||= kept;
    this.#passed ||= !kept;
    return kept;
  }

  release() {
    if (!this.#holds) {
      return [];
    }
    this.#holds = false;
    return this.#take(true);
  }

  #take(samePage: boolean) {
    const { pageId, sessionId, userId } = this.#ids;
    return this.#store.take(
      ({ ids }) =>
        ids.userId === userId &&
        ids.sessionId === sessionId &&
        (!samePage || ids.pageId === pageId)
    );
  }
}
