import { fieldsOf, textOf } from "@ownside/analytics-js/values";

import type { MessageReply } from "./message-api.js";
import type { Session } from "./session.js";
import { nextPullKey } from "./visitor.js";
import type { Credentials, Visitor } from "./visitor.js";

/** Decides when the queue can load, after new tokens and after rejected ones. */
export class QueueGate {
  readonly #session: Session;
  readonly #visitor: Visitor;
  /** Tokens that the server rejected for the same user. */
  readonly #rejected = new Set<string | null>();
  #heldSince: number | null = null;
  #paused = false;
  #pausedJwt: string | null = null;
  #pausedUser: string | null = null;
  /** A new token loads the queue before the next check is due. */
  #urgent = false;
  #wasRejected = false;

  constructor(session: Session, visitor: Visitor) {
    this.#session = session;
    this.#visitor = visitor;
  }

  #startOver() {
    this.#paused = false;
    this.#pausedJwt = null;
    this.#wasRejected = false;
    this.#heldSince = null;
    this.#rejected.clear();
  }

  /** Another visitor uses the page now. */
  changeUser(changed = true) {
    this.#visitor.releaseJwt();
    this.#startOver();
    if (changed) {
      this.#urgent = true;
    }
  }

  /** Use another token. The result tells whether it names another visitor. */
  setJwt(value: string | null) {
    const visitor = this.#visitor;
    if (!visitor.acceptJwt(value)) {
      return false;
    }
    const jwt = value?.trim() || null;
    if (jwt === visitor.jwt && !this.#paused) {
      return false;
    }
    const before = visitor.user;
    visitor.storeJwt(jwt);
    const changed = visitor.user !== before;
    if (changed) {
      this.#startOver();
    }
    this.#paused = false;
    this.#urgent = true;
    return changed;
  }

  /** Send a request and notice when the server rejects its token. */
  async watch(send: () => Promise<MessageReply | undefined>) {
    const used = this.#visitor.credentials;
    const reply = await send();
    this.isRejected(reply, used);
    return reply;
  }

  /** Pause when the server rejects the token. The result tells whether it did. */
  isRejected(reply: MessageReply | undefined, used: Credentials) {
    const now = this.#visitor.credentials;
    if (
      reply?.status !== 401 ||
      used.user !== now.user ||
      used.jwt !== now.jwt
    ) {
      return false;
    }
    if (this.#wasRejected && used.user !== this.#pausedUser) {
      this.#startOver();
    }
    this.#paused = true;
    this.#pausedJwt = used.jwt;
    this.#pausedUser = used.user;
    this.#wasRejected = true;
    if (this.#rejected.has(used.jwt)) {
      return true;
    }
    this.#rejected.add(used.jwt);
    const reason = textOf(fieldsOf(reply.data).reason);
    this.#session.log(`User JWT rejected (${reason ?? "no reason"}).`);
    this.#session.events.dispatch(
      "userJwtRejected",
      reason === undefined ? {} : { reason }
    );
    return true;
  }

  get #isPaused() {
    const { jwt, user } = this.#visitor.credentials;
    if (this.#wasRejected && user !== this.#pausedUser) {
      this.#startOver();
    }
    if (this.#paused && jwt !== this.#pausedJwt) {
      this.#paused = false;
      this.#pausedJwt = null;
    }
    return this.#paused;
  }

  /** Whether to load the queue now. The interval is in seconds. */
  isOpen(interval: number) {
    if (this.#isPaused) {
      this.#session.log("Queue fetches wait for a new user JWT.");
      return false;
    }
    if (this.#urgent) {
      const since = this.#wasRejected ? this.#heldSince : null;
      return since === null || Date.now() >= since + interval * 1000;
    }
    return this.#session.storage.read(nextPullKey) === null;
  }

  begin() {
    if (this.#urgent) {
      this.#urgent = false;
      if (this.#wasRejected) {
        this.#heldSince = Date.now();
      }
    }
  }

  accepted() {
    this.#wasRejected = false;
    this.#heldSince = null;
  }
}
