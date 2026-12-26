import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

interface Write {
  /** Zero writes a session cookie. */
  seconds: number;
  /** Look for the narrowest domain again and clear older copies. */
  replace: boolean;
  backup: boolean;
  maximum: number;
  prefix?: string;
}

const address = /^\d+(?:\.\d+){3}$/u;
const expired = new Date(0).toUTCString();

const readValue = (name: string, maximum: number, prefix = "") => {
  const value = cookieEntries()
    .find(([key, text]) => key === name && text.startsWith(prefix))?.[1]
    .slice(prefix.length);
  return value && value.length <= maximum ? value : undefined;
};
const forgetBackup = (name: string) => {
  writeStorage("localStorage", `${name}_exp`, null);
  writeStorage("localStorage", name, null);
};
const readBackup = (name: string, maximum: number) => {
  const limit = readStorage("localStorage", `${name}_exp`);
  if (limit === null) {
    return;
  }
  if (Date.now() > Date.parse(limit)) {
    forgetBackup(name);
    return;
  }
  const value = readStorage("localStorage", name);
  return value && value.length <= maximum ? value : undefined;
};

/** First-party cookies with a localStorage copy, on the widest writable domain. */
export class Identity {
  readonly cookie = readValue;
  readonly backup = readBackup;
  private readonly domain: string;
  private readonly flags: string;
  private scope: string | undefined;

  constructor(domain = "", flags = "") {
    this.domain = domain.toLowerCase();
    this.flags = flags;
  }

  private put(name: string, value: string, expires: string, domain: string) {
    const attributes = [
      expires && `expires=${expires}`,
      domain && `domain=.${domain}`,
      "path=/",
      this.flags,
    ];
    writeCookie(name, value, attributes.filter(Boolean).join(";"));
  }

  private domains() {
    const { hostname } = location;
    return address.test(hostname)
      ? []
      : cookieDomains(hostname).filter(
          (name) => !this.domain || name.toLowerCase() === this.domain
        );
  }

  write(name: string, value: string, options: Write) {
    const { backup, maximum, prefix = "", replace, seconds } = options;
    if (!value || value.length > maximum) {
      return;
    }
    const expires = seconds
      ? new Date(Date.now() + seconds * 1000).toUTCString()
      : "";
    if (backup && expires) {
      writeStorage("localStorage", name, value);
      writeStorage("localStorage", `${name}_exp`, expires);
    }
    if (this.scope === undefined || replace) {
      let stale = replace;
      for (const domain of this.domains()) {
        if (stale) {
          this.put(name, "", expired, domain);
          stale = this.cookie(name, maximum, prefix) !== undefined;
        }
        if (!stale) {
          this.put(name, prefix + value, expires, domain);
          if (this.cookie(name, maximum, prefix)) {
            this.scope = domain;
            return;
          }
        }
      }
      this.scope = "";
    }
    this.put(name, prefix + value, expires, this.scope);
  }

  /** Delete the cookie from every domain it can live on, and its backup. */
  clear(name: string) {
    forgetBackup(name);
    for (const domain of ["", ...cookieDomains(location.hostname)]) {
      this.put(name, "", expired, domain);
    }
  }
}

const hexadecimal = /^[\da-f]{32}$/u;
export const isIdentifier = (value: string) => hexadecimal.test(value);

/** A time-based (version 1) UUID without separators and with a random node. */
export const timeId = () => {
  const random = crypto.getRandomValues(new Uint8Array(10));
  const [sequence = 0, low = 0, node = 0] = random;
  const jitter = BigInt((random[8] ?? 0) + (random[9] ?? 0) * 256) % 10_000n;
  // UUID time counts 100 ns steps from the start of the Gregorian calendar.
  const time = (BigInt(Date.now()) + 12_219_292_800_000n) * 10_000n + jitter;
  const digits = time.toString(16).padStart(15, "0").slice(-15);
  random[0] = (sequence % 64) + 128;
  random[1] = low;
  random[2] = node % 2 ? node : node + 1;
  const tail = Array.from(random.subarray(0, 8), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `${digits.slice(7)}${digits.slice(3, 7)}1${digits.slice(0, 3)}${tail}`;
};
