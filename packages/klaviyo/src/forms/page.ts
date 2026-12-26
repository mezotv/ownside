import { every, later } from "@ownside/core/client";
import { documentHeight, observeRoutes } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isDate,
  isFields,
  isText,
  listOf,
  parseValue,
} from "@ownside/core/values";

import { closestTo } from "../elements.js";
import type { Identity } from "../identity.js";
import { readLinkIdentity } from "../visit.js";
import { readCart } from "./cart.js";
import type { PageState } from "./rules.js";
import { watchStock } from "./stock.js";
import { readMembership } from "./targeting.js";

const visitsKey = "klaviyoPagesVisitCountV2";
const quickScroll = 50;
const sample = 16;
const cartTries = 5;
const cartPause = 500;
const eventLifetime = 3_600_000;
const mostEvents = 1000;

interface WatchOptions {
  company: string;
  identity: Identity;
  place: Pick<PageState, "continent" | "country">;
  signal: AbortSignal;
  /** The rule types that some form uses. */
  types: ReadonlySet<string>;
}
/** The kind of change. A new page starts the rules again. */
type Listener = (isNewPage: boolean) => void;

/** Remember each address of this session once, without its query. */
const countVisit = () => {
  const address = location.origin + location.pathname;
  const stored = listOf(
    parseValue(readStorage("sessionStorage", visitsKey))
  ).filter((item) => isText(item));
  const visits = [...new Set([...stored, address])];
  return writeStorage("sessionStorage", visitsKey, JSON.stringify(visits))
    ? visits.length
    : Infinity;
};

const readScroll = () => {
  const room = documentHeight() - window.innerHeight;
  return room > 0 ? (window.scrollY / room) * 100 : 0;
};

/** Observes what the display rules of the forms depend on. */
export class PageWatcher {
  readonly state: PageState;
  private listener: Listener | undefined;
  private readonly options: WatchOptions;
  private path = location.pathname;

  constructor(options: WatchOptions) {
    this.options = options;
    this.state = {
      ...options.place,
      cart: undefined,
      events: [],
      exiting: false,
      known: this.isKnown(),
      membership: undefined,
      requested: undefined,
      scrolled: 0,
      stock: undefined,
      time: 0,
      visits: countVisit(),
    };
  }

  private isKnown() {
    const { company, identity } = this.options;
    const { $email, $exchange_id, $phone_number } = identity.fields ?? {};
    const link = readLinkIdentity(company);
    return Boolean(
      $email || $exchange_id || $phone_number || link?._kx || link?.$email
    );
  }

  private notify() {
    this.listener?.(false);
  }

  /** Begin once the forms are ready. The listener runs after each change. */
  start(listener: Listener) {
    this.listener = listener;
    const { signal, types } = this.options;
    observeRoutes(signal, ["pop", "push", "replace"], () => this.changePage());
    if (types.has("DELAY")) {
      every(signal, 1000, () => {
        this.state.time += 1;
        this.notify();
      });
    }
    if (types.has("SCROLL_PERCENTAGE")) {
      this.watchScroll();
    }
    if (types.has("EXIT_INTENT")) {
      this.watchExit();
    }
    this.watchIdentity();
    this.watchElements();
    if (types.has("PROFILE_EVENT_TRACKED")) {
      this.watchEvents();
    }
    if (types.has("BACK_IN_STOCK")) {
      watchStock(signal, (stock) => {
        this.state.stock = stock;
        this.notify();
      });
    }
    if (types.has("CART_CONTENT")) {
      this.watchCart();
    }
    if (types.has("GROUPS_TARGETING") || types.has("CHANNEL_TARGETING")) {
      void this.loadMembership();
    }
  }

  /** Let the page open one form by name. */
  request(formId: string) {
    this.state.requested = formId;
    this.notify();
    this.state.requested = undefined;
  }

  private changePage() {
    if (location.pathname === this.path) {
      return;
    }
    this.path = location.pathname;
    Object.assign(this.state, {
      events: [],
      exiting: false,
      scrolled: 0,
      time: 0,
    });
    this.state.visits = countVisit();
    this.listener?.(true);
  }

  private watchEvents() {
    const { signal } = this.options;
    window.addEventListener(
      "validatedProfileEvent",
      (event) => {
        if (!(event instanceof CustomEvent)) {
          return;
        }
        const detail: Fields = fieldsOf(event.detail);
        const { metric, properties, time } = detail;
        if (isText(metric) && isFields(properties)) {
          const now = Date.now();
          this.state.events = [
            ...this.state.events.filter(
              (item) => item.time > now - eventLifetime
            ),
            { metric, properties, time: isDate(time) ? time.getTime() : now },
          ].slice(-mostEvents);
          this.notify();
        }
      },
      { signal }
    );
    // A form can wait until some time after the event.
    every(signal, 1000, () => this.notify());
  }

  private watchScroll() {
    const { signal } = this.options;
    window.addEventListener(
      "scroll",
      () => {
        this.state.scrolled = readScroll();
        this.notify();
      },
      { passive: true, signal }
    );
  }

  private leave() {
    this.state.exiting = true;
    this.notify();
  }

  private watchExit() {
    const { signal } = this.options;
    document.body.addEventListener(
      "mouseleave",
      ({ clientX, clientY }) => {
        const isInside =
          clientX > 0 &&
          clientY > 0 &&
          clientX < window.innerWidth &&
          clientY < window.innerHeight;
        if (!isInside) {
          this.leave();
        }
      },
      { signal }
    );
    let last = window.scrollY;
    let isWaiting = false;
    // A quick swipe back to the top is the exit sign on a phone.
    window.addEventListener(
      "touchmove",
      () => {
        if (isWaiting) {
          return;
        }
        isWaiting = true;
        later(signal, sample, () => {
          isWaiting = false;
          if (last - window.scrollY > quickScroll) {
            this.leave();
          }
          last = window.scrollY;
        });
      },
      { passive: true, signal }
    );
  }

  private watchIdentity() {
    const { signal, types } = this.options;
    const check = () => {
      const known = this.isKnown();
      if (known !== this.state.known) {
        this.state.known = known;
        if (types.has("GROUPS_TARGETING") || types.has("CHANNEL_TARGETING")) {
          void this.loadMembership();
        }
        this.notify();
      }
    };
    if (
      ["CHANNEL_TARGETING", "EXISTING_USER", "GROUPS_TARGETING"].some((type) =>
        types.has(type)
      )
    ) {
      every(signal, 1000, check);
    }
  }

  private watchElements() {
    const { signal, types } = this.options;
    if (!types.has("ELEMENT_EXISTS")) {
      return;
    }
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => this.notify());
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    signal.addEventListener(
      "abort",
      () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      },
      { once: true }
    );
  }

  private watchCart() {
    const { signal } = this.options;
    void this.loadCart();
    document.addEventListener(
      "click",
      ({ target }) => {
        if (
          target instanceof Element &&
          closestTo(target, "form[action*='/cart'] button")
        ) {
          this.reloadCart(JSON.stringify(this.state.cart), 1);
        }
      },
      { capture: true, signal }
    );
  }

  private async loadCart() {
    const { signal } = this.options;
    const cart = await readCart(signal);
    if (cart && !signal.aborted) {
      this.state.cart = cart;
      this.notify();
    }
  }

  /** The store needs a moment, so look again until the cart changes. */
  private reloadCart(before: string | undefined, attempt: number) {
    const load = async () => {
      await this.loadCart();
      if (attempt < cartTries && JSON.stringify(this.state.cart) === before) {
        this.reloadCart(before, attempt + 1);
      }
    };
    later(this.options.signal, attempt * cartPause, () => {
      void load();
    });
  }

  private async loadMembership() {
    const { company, identity, signal } = this.options;
    const membership = await readMembership(signal, company, identity);
    if (!signal.aborted) {
      this.state.membership = membership;
      this.notify();
    }
  }
}
