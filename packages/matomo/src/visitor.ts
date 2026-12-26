import type { BrowserFeatures } from "./browser-features.js";
import type { CookieJar } from "./cookie-jar.js";
import type { Settings } from "./settings.js";
import { readParameter } from "./url.js";

export const visitorParameter = "pk_vid";
const seconds = () => Math.round(Date.now() / 1000);
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

export type VisitorInfo = [
  isNew: string,
  id: string,
  created: string | number,
  ...rest: string[],
];

/** The visitor ID and its cookie. */
export class Visitor {
  readonly #features: BrowserFeatures;
  readonly #jar: CookieJar;
  readonly #settings: Settings;
  /** An ID that the page set or that another domain passed on. */
  id = "";

  constructor(settings: Settings, jar: CookieJar, features: BrowserFeatures) {
    this.#settings = settings;
    this.#jar = jar;
    this.#features = features;
  }

  #deviceId() {
    if (this.#settings.detectFeatures) {
      this.#features.detect();
    }
    return this.#features.deviceId();
  }

  /** Accept an ID from a link only in the same browser and for a short time. */
  #fromLink() {
    if (!this.#settings.crossDomain) {
      return "";
    }
    const value = readParameter(this.#settings.href, visitorParameter);
    const parts =
      /^(?<id>[a-z\d]{16})(?<time>\d{10})(?<device>[a-z\d]{6})$/iu.exec(
        value
      )?.groups;
    if (!parts?.id || parts.device !== this.#deviceId()) {
      return "";
    }
    const age = Math.floor(Date.now() / 1000) - Number(parts.time);
    const limit = this.#settings.crossDomainSeconds;
    return limit <= 0 || (age >= 0 && age <= limit) ? parts.id : "";
  }

  /** The parameter value that hands this visitor to another domain. */
  linkValue(id: string) {
    return `${id}${Math.floor(Date.now() / 1000)}${this.#deviceId()}`;
  }

  read(): VisitorInfo {
    this.id ||= this.#fromLink();
    const stored = this.#jar.readOwn("id");
    if (stored) {
      const [id = "", created = "", ...rest] = stored.split(".");
      return ["0", this.id || id, created, ...rest];
    }
    return ["1", this.id || (this.#jar.enabled ? randomId() : ""), seconds()];
  }

  store([, id, created]: VisitorInfo = this.read()) {
    if (!this.#settings.siteId) {
      return;
    }
    const lifetime =
      Number(created) * 1000 + this.#settings.visitorTimeout - Date.now();
    this.#jar.writeOwn("id", `${id}.${created}.`, lifetime);
  }
}
