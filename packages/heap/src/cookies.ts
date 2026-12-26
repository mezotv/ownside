import { writeCookie } from "@ownside/core/cookies";
import { gunzipSync } from "@ownside/core/gunzip";
import { gzipSync } from "@ownside/core/gzip";
import { isNumber, isText, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { byteLength, newId } from "./limits.js";
import type { Settings } from "./settings.js";
import { abbreviate, expand } from "./short-names.js";
import type { Store, StoreOptions } from "./stores.js";

const largest = 3500;
interface CookieOptions extends StoreOptions {
  domain?: string;
}

const uncompressed = (text: string) => {
  try {
    return gunzipSync(
      Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0)
    );
  } catch {
    return text;
  }
};
const unescaped = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return decodeURIComponent(text.replaceAll(/%(?![0-9A-Fa-f]{2})/gu, "%25"));
  }
};
const decode = (text: string) =>
  /^[A-Za-z0-9+/=]+$/u.test(text) && text.length % 4 === 0
    ? uncompressed(text)
    : unescaped(text);

const matches = (name: string) =>
  document.cookie
    .split(";")
    .map((pair) => pair.trimStart())
    .filter((pair) => pair.startsWith(`${name}=`))
    .map((pair) => pair.slice(name.length + 1));

/** Heap's cookies. They hold JSON, compressed when the settings ask for it. */
export class CookieJar implements Store {
  #site: string | undefined;
  readonly #settings: () => Settings;
  readonly #signal: AbortSignal;
  /** After the signal aborts, the jar only reads and deletes. */
  constructor(settings: () => Settings, signal: AbortSignal) {
    this.#settings = settings;
    this.#signal = signal;
  }
  /** The widest domain that accepts cookies. Addresses and `localhost` have none. */
  get site() {
    this.#site ??= this.#findSite();
    return this.#site;
  }
  get(key: string): Value {
    const found = matches(key);
    let text = found[0] && decode(found[0]);
    if (found.length > 1) {
      text = this.#resolve(key, found) ?? text;
    }
    if (!text) {
      return null;
    }
    const value = parseValue(text);
    return value === undefined || isNumber(value) ? text : expand(value);
  }
  remove(key: string) {
    this.set(key, "", { expires: -60_000 });
  }
  set(key: string, value: Value, options: CookieOptions = {}) {
    if (this.#signal.aborted && !((options.expires ?? 0) < 0)) {
      return false;
    }
    const text = this.#encode(value, options.isPlain ?? false);
    if (byteLength(text) > largest) {
      return false;
    }
    const { privacy, restrictCookiesToSubdomain } = this.#settings();
    const isSecure =
      location.protocol === "https:" && Boolean(privacy?.enableSecureCookies);
    const domain =
      options.domain ??
      (restrictCookiesToSubdomain ? location.hostname : this.site);
    const { expires } = options;
    // Deletion must work with a page clock that runs ahead of the browser's.
    const end = (expires ?? 0) < 0 ? 0 : Date.now() + (expires ?? 0);
    const attributes = [
      ...(expires === undefined
        ? []
        : [`expires=${new Date(end).toUTCString()}`]),
      `SameSite=${isSecure ? "None" : "Lax"}`,
      "path=/",
      ...(domain ? [`domain=.${domain}`] : []),
      ...(isSecure ? ["secure"] : []),
    ];
    writeCookie(encodeURIComponent(key), text, attributes.join("; "));
    return true;
  }

  #encode(value: Value, isPlain: boolean) {
    if (isText(value) && /^\d{13}$/u.test(value)) {
      return value;
    }
    const { classicSDKCompatibility, compressCookies } = this.#settings();
    if (!compressCookies || classicSDKCompatibility || isPlain) {
      return encodeURIComponent(isText(value) ? value : JSON.stringify(value));
    }
    const text = isText(value) ? value : JSON.stringify(abbreviate(value));
    return btoa(String.fromCodePoint(...gzipSync(text)));
  }

  /** A host and its site can hold the same name. Keep the one that we cannot delete. */
  #resolve(key: string, found: readonly string[]) {
    if (this.#signal.aborted) {
      return;
    }
    this.set(key, "delete", { expires: -1 });
    const left = matches(key);
    const deleted = found.find((text) => !left.includes(text));
    if (deleted === undefined) {
      return;
    }
    const text = decode(deleted);
    this.set(key, text);
    return text;
  }
  #findSite() {
    const labels = (location.hostname || "localhost").split(".");
    const value = `hld${newId()}`;
    const name = `_hp2_${value}`;
    const domain = labels
      .map((_, index) => labels.slice(-1 - index).join("."))
      .find((candidate) => {
        this.set(name, value, { domain: candidate, expires: 150_000 });
        return this.get(name) === value;
      });
    if (domain) {
      this.set(name, value, { domain, expires: -1 });
    }
    return domain && /[a-z]/iu.test(domain) && domain.includes(".")
      ? domain
      : undefined;
  }
}
