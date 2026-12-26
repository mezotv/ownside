import {
  consentCookie,
  consentRemovedCookie,
  cookieConsentCookie,
  measurementCookie,
} from "./cookie-jar.js";
import { TrackerSettings } from "./tracker-settings.js";

const hour = 3_600_000;
const thirtyYears = 30 * 365 * 24;
const lifetimeOf = (hours: number | undefined) => (hours || thirtyYears) * hour;

/** Consent, cookie consent and opt-out. */
export abstract class TrackerConsent extends TrackerSettings {
  disableCookies() {
    this.jar.disabled = true;
    if (this.settings.siteId) {
      this.clearCookies();
    }
  }

  deleteCookies() {
    this.jar.removeOwned();
  }

  /** Respect the browser's Do Not Track setting. */
  setDoNotTrack(enabled: boolean) {
    this.settings.doNotTrack =
      enabled && ["1", "yes"].includes(navigator.doNotTrack ?? "");
    if (this.settings.doNotTrack) {
      this.disableCookies();
    }
  }

  /** Delete the visitor after a refusal, whatever earlier pages configured. */
  forgetVisitorCookies() {
    this.jar.forgetOwned();
  }

  /** The package's consent option denies cookies, and nobody has agreed since. */
  get #isRefused() {
    return this.page.requiresConsent && !this.consent.confirmed;
  }

  setCookieConsentGiven() {
    if (
      !this.jar.disabled ||
      this.settings.doNotTrack ||
      this.page.installing ||
      this.#isRefused
    ) {
      return false;
    }
    this.jar.disabled = false;
    if (!this.settings.detectFeatures) {
      this.enableBrowserFeatureDetection();
    }
    if (!this.settings.siteId || !this.sender.started) {
      return false;
    }
    this.visitor.store();
    this.track("ping=1", null, "ping");
    return true;
  }

  requireCookieConsent() {
    if (this.getRememberedCookieConsent()) {
      return false;
    }
    this.disableCookies();
    return true;
  }

  getRememberedCookieConsent() {
    return this.jar.read(cookieConsentCookie) ?? null;
  }

  rememberCookieConsentGiven(hours?: number) {
    if (this.#isRefused) {
      return;
    }
    this.setCookieConsentGiven();
    this.jar.write(cookieConsentCookie, Date.now(), lifetimeOf(hours));
  }

  forgetCookieConsentGiven() {
    this.undecided = false;
    this.jar.remove(cookieConsentCookie);
    this.disableCookies();
  }

  isConsentRequired() {
    return this.consent.required;
  }

  hasConsent() {
    return this.consent.given;
  }

  hasVisitorConsented() {
    return this.consent.visitorConsented();
  }

  getRememberedConsent() {
    const value = this.jar.read(consentCookie);
    if (this.jar.read(consentRemovedCookie)) {
      if (value) {
        this.jar.remove(consentCookie);
      }
      return null;
    }
    return value || null;
  }

  hasRememberedConsent() {
    return this.getRememberedConsent() !== null;
  }

  #requireConsent(byPage: boolean) {
    // The package's option wins over a choice that an earlier page remembered.
    this.consent.require(
      !this.page.requiresConsent && this.hasRememberedConsent(),
      byPage
    );
    if (!this.consent.given) {
      this.jar.disabled = true;
    }
    const id = this.page.count("consent") + 1;
    this.page.plugins.set(`CoreConsent${id}`, {
      unload: () => {
        if (!this.consent.given) {
          this.clearCookies();
        }
      },
    });
  }

  /** Hold every request until the visitor agrees. */
  requireConsent() {
    this.#requireConsent(true);
  }

  /** Keep sending, but leave out campaign details until the visitor agrees. */
  requireConsentForRestrictedData() {
    return this.consent.restrict();
  }

  isRestrictedDataConsentRequired() {
    return this.consent.restricted;
  }

  setConsentGiven(cookies?: boolean, measurement = true) {
    if (this.page.installing) {
      return;
    }
    this.undecided = false;
    const { consent } = this;
    const { confirmed } = this.consent;
    consent.change(() => {
      consent.give(measurement);
      if (!this.settings.detectFeatures) {
        this.enableBrowserFeatureDetection();
      }
      this.jar.remove(consentRemovedCookie);
      this.sender.releaseForConsent();
      const pinged =
        (cookies ?? !consent.restricted) && this.setCookieConsentGiven();
      if (
        consent.restricted &&
        measurement &&
        !confirmed &&
        !pinged &&
        this.settings.siteId &&
        this.sender.started
      ) {
        this.track("ping=1", null, "ping");
      }
    });
  }

  rememberConsentGiven(hours?: number) {
    const { restricted } = this.consent;
    this.setConsentGiven(!restricted);
    const now = Date.now();
    this.jar.write(consentCookie, now, lifetimeOf(hours));
    if (restricted && !this.settings.doNotTrack) {
      this.jar.write(measurementCookie, now, lifetimeOf(hours));
      this.consent.remember();
    }
  }

  forgetConsentGiven(hours?: number) {
    if (!this.consent.restricted) {
      this.optUserOut(hours);
      return;
    }
    this.undecided = false;
    if (this.consent.confirmed) {
      // These requests can hold what only the consent to measurement allowed.
      this.#dropWaiting();
    }
    this.consent.withdraw();
    this.jar.remove(measurementCookie);
    this.jar.remove(consentCookie);
  }

  #dropWaiting() {
    this.queue.clear();
    this.sender.cancelWaiting();
  }

  /** Stop all tracking for this visitor and remember it. */
  optUserOut(hours?: number) {
    this.jar.remove(consentCookie);
    this.jar.remove(measurementCookie);
    this.jar.write(consentRemovedCookie, Date.now(), lifetimeOf(hours));
    this.#dropWaiting();
    this.forgetCookieConsentGiven();
    this.consent.optOut();
    this.#requireConsent(false);
  }

  isUserOptedOut() {
    return !this.consent.given;
  }

  forgetUserOptOut() {
    this.consent.undoOptOut();
    this.setConsentGiven(false, false);
  }
}
