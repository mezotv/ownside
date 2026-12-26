import { parseFields, textOf } from "@ownside/analytics-js/values";
import { randomId, sha256 } from "@ownside/core/crypto";

import { day } from "./message-storage.js";
import type { Session } from "./session.js";

const userKey = "gist.web.userToken";
const guestKey = "gist.web.guestUserToken";
const usesGuestKey = "gist.web.usingGuestUserToken";
const jwtKey = "gist.web.userJwt";
export const nextPullKey = "gist.web.userQueueNextPullCheck";

/** Header values hold one byte per character and no line breaks. */
const fitsHeader = (value: string) =>
  [...value].every((letter) => {
    const code = letter.codePointAt(0) ?? 0;
    return code <= 255 && ![0, 10, 13].includes(code);
  });
const fitsByte = (value: string) =>
  [...value].every((letter) => (letter.codePointAt(0) ?? 0) <= 255);

/** Read who a token names. The server checks the signature. */
const readSubject = (jwt: string | null) => {
  const parts = jwt?.split(".") ?? [];
  if (parts.length !== 3) {
    return null;
  }
  try {
    const binary = atob(
      (parts[1] ?? "").replaceAll("-", "+").replaceAll("_", "/")
    );
    const bytes = Uint8Array.from(
      binary,
      (letter) => letter.codePointAt(0) ?? 0
    );
    const subject = textOf(parseFields(new TextDecoder().decode(bytes))?.sub);
    return subject && fitsByte(subject) ? subject : null;
  } catch {
    return null;
  }
};

export interface Credentials {
  jwt: string | null;
  user: string | null;
}

/** Who gets the messages: a token, a user identifier or an anonymous guest. */
export class Visitor {
  readonly #session: Session;
  /** Tokens that this page handed over. Another tab can store a newer one. */
  readonly #handed = new Set<string>();
  #lastJwt: string | null = null;

  constructor(session: Session) {
    this.#session = session;
  }

  get jwt() {
    return this.#session.storage.read<string>(jwtKey) || null;
  }

  get #plainUser() {
    return this.#session.storage.read<string>(userKey);
  }

  get #subject() {
    return readSubject(this.jwt);
  }

  get #usesGuest() {
    return this.#session.storage.read(usesGuestKey) !== null;
  }

  get hasNamedToken() {
    return this.#subject !== null;
  }

  get isAnonymous() {
    return !this.hasNamedToken && this.#usesGuest;
  }

  get user() {
    return this.#subject ?? this.#plainUser;
  }

  get encodedUser() {
    const { user } = this;
    return user === null ? null : btoa(user);
  }

  get credentials(): Credentials {
    return { jwt: this.jwt, user: this.user };
  }

  /** Name of a stored value that belongs to one visitor. */
  async key(start: string, end = "") {
    const { user } = this;
    return user === null ? null : `${start}.${await sha256(user)}${end}`;
  }

  /** Set the user. The result tells whether the queue must load again. */
  setUser(user: string) {
    const { storage } = this.#session;
    const before = this.#plainUser;
    const wasGuest = this.#usesGuest;
    storage.write(userKey, user, 30 * day);
    if (wasGuest) {
      storage.remove(nextPullKey);
      storage.remove(usesGuestKey);
    }
    return wasGuest || before !== user;
  }

  /** Give a visitor without a user the same random name on every visit. */
  useGuest() {
    const { storage } = this.#session;
    if (this.#plainUser !== null) {
      return;
    }
    let guest = storage.read<string>(guestKey);
    if (guest === null) {
      guest = randomId();
      storage.write(guestKey, guest);
    }
    storage.write(userKey, guest);
    storage.write(usesGuestKey, true);
  }

  forgetUser() {
    this.#session.storage.remove(userKey);
    this.forgetJwt();
  }

  forgetJwt() {
    this.#session.storage.remove(jwtKey);
  }

  /** Forget the token in this page too, so that a later one starts over. */
  releaseJwt() {
    if (this.jwt !== null) {
      this.forgetJwt();
    }
    this.#lastJwt = null;
  }

  /** Accept a token, unless it cannot be sent or another tab has a newer one. */
  acceptJwt(value: string | null) {
    const jwt = value?.trim() || null;
    if (jwt !== null && !fitsHeader(jwt)) {
      this.#session.log("User JWT ignored: a request header can't carry it.");
      return false;
    }
    const stored = this.jwt;
    const isOwn = jwt === stored || stored === this.#lastJwt;
    if (!isOwn && (jwt === null || this.#handed.has(jwt))) {
      this.#session.log("User JWT ignored: another tab replaced it.");
      return false;
    }
    if (jwt !== null) {
      this.#remember(jwt);
    }
    this.#lastJwt = jwt;
    return true;
  }

  #remember(jwt: string) {
    this.#handed.add(jwt);
    const [oldest] = this.#handed;
    if (this.#handed.size > 20 && oldest !== undefined) {
      this.#handed.delete(oldest);
    }
  }

  storeJwt(jwt: string | null) {
    if (jwt === null) {
      this.forgetJwt();
    } else {
      this.#session.storage.write(jwtKey, jwt, 30 * day);
    }
  }
}
