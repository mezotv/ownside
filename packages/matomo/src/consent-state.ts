import {
  consentCookie,
  consentRemovedCookie,
  isStored,
  measurementCookie,
} from "./cookie-jar.js";
import type { CookieJar } from "./cookie-jar.js";
import { reportError } from "./page.js";
import type { Page } from "./page.js";
import type { Tracker } from "./tracker.js";

/** What the visitor and the page decided about tracking. */
export class ConsentState {
  readonly #jar: CookieJar;
  readonly #page: Page;
  readonly #tracker: () => Tracker;
  /** The page itself called requireConsent. An opt-out also requires consent. */
  #requiredByPage = false;
  #remembered = false;
  /** The visitor agreed to measurement. Only used with restricted data. */
  #measured = false;
  /** Only an opt-out made consent required. */
  #requiredByOptOut = false;
  required = false;
  restricted = false;
  /** Requests may leave the page. */
  given: boolean;

  constructor(page: Page, jar: CookieJar, tracker: () => Tracker) {
    this.#page = page;
    this.#jar = jar;
    this.#tracker = tracker;
    this.given = !jar.read(consentRemovedCookie);
  }

  /** Requests carry consent=1. */
  get confirmed() {
    return (this.restricted && this.#measured) || (this.required && this.given);
  }

  get #agreed() {
    return (
      (this.restricted && this.#measured) ||
      (this.#requiredByPage && this.required && this.given)
    );
  }

  /** Run a change. Tell listeners when it is the change that gives consent. */
  change(task: () => void) {
    const before = this.#agreed;
    task();
    if (before || !this.#agreed) {
      return;
    }
    this.#page.later(0, () => {
      if (!this.#agreed) {
        return;
      }
      for (const handler of this.#page.handlers("ConsentGiven")) {
        try {
          // SAFETY: Matomo passes the tracker to handlers of this event.
          (handler as (this: Window, tracker: Tracker) => void).call(
            window,
            this.#tracker()
          );
        } catch {
          reportError("A ConsentGiven event handler failed.");
        }
      }
    });
  }

  /** Follow a choice that another tab or an opt-out form stored. */
  refresh() {
    if (this.#jar.read(consentRemovedCookie)) {
      this.given = false;
      this.#measured = false;
      return;
    }
    this.change(() => {
      if (this.#jar.read(consentCookie)) {
        this.given = true;
      }
      if (!this.restricted) {
        return;
      }
      if (this.#jar.read(measurementCookie)) {
        this.#measured = true;
        this.#remembered = true;
      } else if (this.#remembered && !isStored(measurementCookie)) {
        this.#measured = false;
        this.#remembered = false;
      }
    });
  }

  visitorConsented() {
    this.refresh();
    return this.#agreed;
  }

  restrict() {
    if (this.required) {
      reportError(
        "Matomo ignores requireConsentForRestrictedData() after requireConsent()."
      );
      return false;
    }
    this.change(() => {
      this.restricted = true;
    });
    return (
      Boolean(this.#jar.read(consentRemovedCookie)) ||
      !this.#jar.read(measurementCookie)
    );
  }

  require(given: boolean, byPage: boolean) {
    this.change(() => {
      if (byPage) {
        this.#requiredByPage = true;
        if (this.restricted) {
          reportError(
            "requireConsent() replaces requireConsentForRestrictedData(). Matomo sends nothing until consent is given."
          );
          this.restricted = false;
        }
      }
      this.required = true;
      this.given = given;
    });
  }

  give(measurement: boolean) {
    this.given = true;
    this.#measured ||= measurement;
  }

  remember() {
    this.#remembered = isStored(measurementCookie);
  }

  /** Withdraw consent to measurement and keep sending restricted data. */
  withdraw() {
    this.#measured = false;
    this.#remembered = false;
  }

  optOut() {
    this.#measured = false;
    if (this.restricted && !this.required) {
      this.#requiredByOptOut = true;
    }
  }

  undoOptOut() {
    if (this.#requiredByOptOut) {
      this.required = false;
      this.#requiredByOptOut = false;
    }
  }
}
