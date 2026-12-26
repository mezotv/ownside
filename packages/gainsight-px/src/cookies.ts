import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { parseFields, textOf, numberOf } from "@ownside/core/values";

import type { Settings } from "./settings.js";

const isFirefox = () => /firefox/iu.test(navigator.userAgent);
const isFramed = () => window.self !== window.top;

/** Stores the visitor in cookies, or in the storage of the page when asked to. */
export class Cookies {
  readonly #settings: Settings;
  #domain: { host: string; value: string } | undefined;
  readonly #signal: AbortSignal;
  constructor(settings: Settings, signal: AbortSignal) {
    this.#settings = settings;
    this.#signal = signal;
  }
  get #isLocal() {
    return this.#settings.is("localStorageCookie");
  }
  #suffix() {
    const isSecure = window.location.protocol.startsWith("https");
    const sameSite = this.#settings.text("sameSiteCookie") ?? "";
    if (isFramed() && isSecure) {
      return "; SameSite=None; Secure";
    }
    const isKnown = ["Lax", "None", "Strict"].includes(sameSite);
    if (!isKnown && isFirefox()) {
      return "; SameSite=None; Secure";
    }
    return `${isKnown ? `; sameSite=${sameSite}` : ""}${isSecure ? "; Secure" : ""}`;
  }
  /** The widest domain that this page can share cookies with. */
  get domain() {
    return this.#widest() || window.location.hostname;
  }
  /** The widest domain that accepts a cookie. */
  #widest() {
    const { hostname } = window.location;
    if (this.#domain?.host === hostname) {
      return this.#domain.value;
    }
    const labels = hostname.split(".");
    let value = labels.length === 1 ? "" : hostname;
    const first = labels.length - (isFirefox() ? 2 : 1);
    for (let index = first; index >= 0 && labels.length > 1; index -= 1) {
      const domain = `.${labels.slice(index).join(".")}`;
      const name = `apt.temp-${Date.now()}${index}`;
      writeCookie(name, "cookie", `domain=${domain}${this.#suffix()}`);
      if (cookieEntries().some(([key]) => key === name)) {
        writeCookie(name, "", `domain=${domain}; max-age=0${this.#suffix()}`);
        value = domain;
        break;
      }
    }
    this.#domain = { host: hostname, value };
    return value;
  }
  #write(name: string, value: string, lifetime: number, domain: string) {
    const expires = new Date(Date.now() + lifetime).toUTCString();
    writeCookie(
      name,
      encodeURIComponent(value),
      `expires=${expires}; path=/${domain ? `; domain=${domain}` : ""}${this.#suffix()}`
    );
  }
  set(name: string, value: string, lifetime: number) {
    if (this.#signal.aborted || !this.#settings.is("enableTag")) {
      return;
    }
    if (this.#isLocal) {
      window.localStorage.setItem(
        name,
        JSON.stringify(
          Object.fromEntries([
            ["value", encodeURIComponent(value)],
            ["expires", Date.now() + lifetime],
          ])
        )
      );
      return;
    }
    const { hostname } = window.location;
    const isFull = this.#settings.is("fullDomainCookie");
    const widest = this.#widest();
    this.#write(name, "", -1, isFull ? widest : hostname);
    this.#write(name, value, lifetime, isFull ? hostname : widest);
  }
  /** Every value of a cookie. Two can exist when the domain setting changed. */
  all(name: string): string[] {
    if (this.#isLocal) {
      const value = this.get(name);
      return value === undefined ? [] : [value];
    }
    return cookieEntries()
      .filter(([key, value]) => key === name && !value.includes("="))
      .map(([, value]) => decodeURIComponent(value.trim()));
  }
  get(name: string): string | undefined {
    if (!this.#isLocal) {
      const values = this.all(name);
      return values.length === 1 ? values[0] : undefined;
    }
    const stored = parseFields(window.localStorage.getItem(name));
    const expires = numberOf(stored?.expires);
    if (expires && Date.now() > expires) {
      window.localStorage.removeItem(name);
      return;
    }
    const value = textOf(stored?.value);
    return value === undefined ? undefined : decodeURIComponent(value);
  }
  remove(name: string) {
    if (this.#isLocal) {
      window.localStorage.removeItem(name);
      return;
    }
    const isFull = this.#settings.is("fullDomainCookie");
    this.#write(
      name,
      "",
      -1,
      isFull ? window.location.hostname : this.#widest()
    );
  }
  /** Keep one value when the page and its parent domain both hold one. */
  removeDuplicates(name: string) {
    if (!this.#isLocal && this.all(name).length > 1) {
      const isFull = this.#settings.is("fullDomainCookie");
      this.#write(name, "", -1, isFull ? this.#widest() : "");
    }
  }
}
