import {
  cookieBackend,
  isUsable,
  localBackend,
  memoryBackend,
} from "./backends.js";
import type { Config } from "./options.js";

export type ConsentStatus = "denied" | "granted" | "pending";

interface PrivacySignals {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
  msDoNotTrack?: string;
}
const yes = new Set(["true", "1", "yes"]);
const no = new Set(["false", "0", "no"]);

const signalled = (
  host: Window & PrivacySignals = window,
  nav: Navigator & PrivacySignals = navigator
) =>
  [
    nav.doNotTrack,
    nav.msDoNotTrack,
    host.doNotTrack,
    nav.globalPrivacyControl,
  ].some((value) => yes.has(String(value)));

/** The visitor's stored choice, in the same place PostHog's own script keeps it. */
export class Consent {
  readonly #config: () => Config;
  readonly #refused: () => boolean;
  /** The page can refuse through `consent`. Only a new grant ends that, whatever is stored. */
  constructor(config: () => Config, refused: () => boolean = () => false) {
    this.#config = config;
    this.#refused = refused;
  }

  get #name() {
    const {
      consent_persistence_name: name,
      opt_out_capturing_cookie_prefix: prefix,
      token,
    } = this.#config();
    return name || `${prefix || "__ph_opt_in_out_"}${token}`;
  }
  get #backends() {
    const cookie =
      this.#config().opt_out_capturing_persistence_type === "cookie";
    const wanted = cookie ? cookieBackend : localBackend;
    return {
      other: cookie ? localBackend : cookieBackend,
      store: isUsable(wanted) ? wanted : memoryBackend,
    };
  }
  #write(name: string, value: string) {
    const config = this.#config();
    return this.#backends.store.write(name, value, {
      days: config.cookie_expiration,
      secure: config.secure_cookie,
      shared: config.cross_subdomain_cookie,
    });
  }

  get status(): ConsentStatus {
    if (this.#config().respect_dnt && signalled()) {
      return "denied";
    }
    const { other, store } = this.#backends;
    let stored = store.read(this.#name);
    const moved = other.read(this.#name);
    if (moved) {
      if (!stored) {
        this.set(yes.has(moved));
        stored = store.read(this.#name);
      }
      other.remove(this.#name);
    }
    if (yes.has(stored ?? "")) {
      return "granted";
    }
    return no.has(stored ?? "") ? "denied" : "pending";
  }

  get optedOut() {
    const { cookieless_mode: mode, opt_out_capturing_by_default: byDefault } =
      this.#config();
    if (mode === "always" || this.#refused()) {
      return true;
    }
    const { status } = this;
    return (
      status === "denied" ||
      (status === "pending" && (byDefault || mode === "on_reject"))
    );
  }
  /** A rejection that cookieless mode may answer with anonymous events. */
  get rejected() {
    const { status } = this;
    return (
      status === "denied" ||
      (status === "pending" && this.#config().opt_out_capturing_by_default)
    );
  }
  get cookieless() {
    const { cookieless_mode: mode } = this.#config();
    return mode === "always" || (mode === "on_reject" && this.rejected);
  }

  set(granted: boolean) {
    const written = this.#write(this.#name, granted ? "1" : "0");
    if (written && !granted) {
      this.#write(`${this.#name}_out_at`, String(Date.now()));
    }
  }
  /** Forget the choice, but not a refusal that the page passed to `consent`. */
  reset() {
    if (!this.#refused()) {
      this.#backends.store.remove(this.#name);
    }
  }
}
