import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";

import { pathScopes } from "./cookies.js";

const cookie = "aatSession";
const lifetime = 30 * 86_400_000;
const past = "Thu, 01 Jan 1970 00:00:00 GMT";
const format =
  /^amzn1\.(?<level>\d+)\.(?<created>\d+)\.[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu;

interface Session {
  created: number;
  level: number;
  value: string;
}
const parse = (value: string): Session | undefined => {
  const parts = format.exec(value)?.groups;
  const created = Number(parts?.created);
  const level = Number(parts?.level);
  return Number.isSafeInteger(created) && Number.isSafeInteger(level)
    ? { created, level, value }
    : undefined;
};
const stored = () =>
  cookieEntries()
    .filter(([name]) => name === cookie)
    .map(([, value]) => value);

/** Amazon's 30 day session ID, on the widest domain that the browser accepts. */
export class SessionCookie {
  private readonly labels = window.location.hostname
    .toLowerCase()
    .split(".")
    .filter(Boolean);
  private started = false;

  private domain(level: number) {
    return `.${this.labels.slice(-(level + 1)).join(".")}`;
  }
  private sessions(now: number) {
    return stored()
      .flatMap((value) => parse(value) ?? [])
      .filter(
        ({ created, level }) =>
          created <= now &&
          now < created + lifetime &&
          level < this.labels.length
      )
      .toSorted((first, second) => first.level - second.level);
  }
  private write({ created, level, value }: Session) {
    const expires = new Date(created + lifetime).toUTCString();
    writeCookie(
      cookie,
      value,
      `Expires=${expires}; Path=/; Domain=${this.domain(level)}; Secure; SameSite=Lax`
    );
    return stored().includes(value);
  }
  private create() {
    const now = Date.now();
    const [existing] = this.sessions(now);
    if (existing) {
      return this.write(existing) ? existing.value : undefined;
    }
    this.remove();
    const created = 1000 * Math.floor(now / 1000);
    const id = randomId();
    for (const level of this.labels.keys()) {
      const value = `amzn1.${level}.${created}.${id}`;
      if (this.write({ created, level, value })) {
        return value;
      }
      const [other] = this.sessions(now);
      if (other) {
        return other.value;
      }
    }
  }
  /** Return the session ID, and create or renew its cookie the first time. */
  current() {
    if (this.started) {
      return this.sessions(Date.now())[0]?.value;
    }
    const value = this.create();
    this.started = value !== undefined;
    return value;
  }
  remove() {
    this.started = false;
    if (stored().length === 0) {
      return;
    }
    for (const path of pathScopes(window.location.pathname)) {
      const attributes = `Expires=${past}; Path=${path}; Secure; SameSite=Lax`;
      for (const level of this.labels.keys()) {
        writeCookie(cookie, "", `${attributes}; Domain=${this.domain(level)}`);
      }
      writeCookie(cookie, "", attributes);
    }
  }
}
