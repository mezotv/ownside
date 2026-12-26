import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { numberOf, parseFields } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import type { Standing } from "./settings.js";
import { shopCustomer } from "./shop.js";
import { readToken, recognition } from "./visitor.js";

const area = "localStorage";
const hour = 3_600_000;

/** What the browser keeps about the customer. */
export const stored = {
  client: "onsite_client_id",
  message: "pending_chat_message",
  messageEnd: "pending_chat_message_expiry",
  ticket: "active_ticket_id",
  ticketEnd: "active_ticket_expired",
  token: "atlas_token",
  welcome: "welcomeMessageDismissed",
} as const;

const decodeToken = (token: string): Fields => {
  const [, body = ""] = token.split(".");
  try {
    const bytes = Uint8Array.from(
      atob(body.replaceAll("-", "+").replaceAll("_", "/")),
      (letter) => letter.codePointAt(0) ?? 0
    );
    return parseFields(new TextDecoder().decode(bytes)) ?? {};
  } catch {
    return {};
  }
};

/** Knows who uses the hub, and tells the hub when that changes. */
export class HubSession {
  private readonly listeners = new Set<() => void>();
  private readonly tracker: Tracker;
  private readonly usesRecognition: boolean;

  constructor(tracker: Tracker, usesRecognition: boolean) {
    this.tracker = tracker;
    this.usesRecognition = usesRecognition;
  }

  // oxlint-disable-next-line class-methods-use-this -- The session owns what the browser keeps.
  get token() {
    return readToken();
  }

  get fingerprint() {
    return this.usesRecognition ? recognition(this.tracker) : undefined;
  }

  get standing(): Standing {
    if (this.token) {
      return "member";
    }
    return this.fingerprint ? "recognized" : "guest";
  }

  /** The profile that the token names. */
  get person() {
    const { token } = this;
    return token ? decodeToken(token) : {};
  }

  private endsWithin(time: number) {
    const end = numberOf(this.person.exp);
    return end !== undefined && end * 1000 - Date.now() < time;
  }
  /** Whether a store has to give a new token soon. */
  get isEnding() {
    return this.endsWithin(hour);
  }
  get isOver() {
    return this.endsWithin(0);
  }

  onChange(signal: AbortSignal, listener: () => void) {
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), {
      once: true,
    });
  }

  private tell() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  signIn(token: string) {
    writeStorage(area, stored.token, token);
    this.tell();
  }

  /** The services do not accept the session any more. */
  expire() {
    if (this.token) {
      writeStorage(area, stored.token, null);
      writeStorage(area, stored.client, null);
      this.tell();
    }
  }

  signOut() {
    for (const name of [
      stored.token,
      stored.client,
      stored.welcome,
      stored.ticket,
      stored.ticketEnd,
    ]) {
      writeStorage(area, name, null);
    }
    this.tracker.clear();
    this.tell();
  }

  /** The conversation that the visitor has open. An ended one stays for some minutes. */
  get ticket() {
    const end = this.read(stored.ticketEnd);
    if (end && Date.parse(end) < Date.now()) {
      this.dropTicket();
    }
    return this.read(stored.ticket);
  }

  dropTicket() {
    this.write(stored.ticket, null);
    this.write(stored.ticketEnd, null);
  }

  /** A hub with nothing but a chat ends with the login of the store. */
  dropStoreLogin() {
    if (this.person.src === "shopify" && !shopCustomer()) {
      this.signOut();
    }
  }

  // oxlint-disable-next-line class-methods-use-this -- The session owns what the browser keeps.
  read(name: string) {
    return readStorage(area, name) || undefined;
  }

  // oxlint-disable-next-line class-methods-use-this -- The session owns what the browser keeps.
  write(name: string, value: string | null) {
    writeStorage(area, name, value);
  }
}
