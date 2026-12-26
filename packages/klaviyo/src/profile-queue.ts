import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import { jsonHeaders, postJson } from "./api.js";
import type { Identifier } from "./keys.js";
import { formatProfile } from "./profile.js";

const debounce = 300;

interface Reply {
  status: number;
  text: string;
}
interface Change {
  company: string;
  fields: Fields;
  /** Runs after the reply, whatever it says. */
  finish?: (() => void) | undefined;
  handle: (reply: Reply) => void;
  identifiers: Identifier[];
  relationships: Fields | undefined;
  token: string | undefined;
}

/** Sends changes that follow each other quickly as one profile. */
export class ProfileQueue {
  private attributes: Fields = {};
  private finishers: (() => void)[] = [];
  private id: Value;
  private identifiers: Identifier[] = [];
  private last: { cancel: () => void; send: () => void } | undefined;
  private readonly signal: AbortSignal;
  private readonly track: (work: Promise<void>) => Promise<void>;

  constructor(
    signal: AbortSignal,
    track: (work: Promise<void>) => Promise<void>
  ) {
    this.signal = signal;
    this.track = track;
  }

  flush() {
    this.last?.send();
  }

  /** Drop the changes that were not sent yet. */
  clear() {
    this.last?.cancel();
    for (const finish of this.take()) {
      finish();
    }
  }

  /** Begin a new group. Returns who waits for the last one. */
  private take() {
    this.last = undefined;
    this.attributes = {};
    this.id = undefined;
    this.identifiers = [];
    return this.finishers.splice(0);
  }

  /** Only the last change of a group handles the reply. */
  add(change: Change) {
    const { company, fields, handle, identifiers, relationships, token } =
      change;
    if (change.finish) {
      this.finishers.push(change.finish);
    }
    const types = new Set(identifiers.map(({ type }) => type));
    this.identifiers = [
      ...this.identifiers.filter(({ type }) => !types.has(type)),
      ...identifiers,
    ];
    const profile = fieldsOf(formatProfile(fields, token));
    this.attributes = {
      ...this.attributes,
      ...profile,
      ...(this.identifiers.length > 0 && { identifiers: this.identifiers }),
    };
    this.id = profile.id || this.id;
    const body = JSON.stringify({
      data: {
        type: "profile",
        ...(this.id && { id: this.id }),
        attributes: this.attributes,
        relationships,
      },
    });
    const send = () => {
      this.last?.cancel();
      void this.track(this.deliver(company, body, handle, this.take()));
    };
    this.last?.cancel();
    this.last = { cancel: later(this.signal, debounce, send), send };
  }

  private async deliver(
    company: string,
    body: string,
    handle: Change["handle"],
    finishers: readonly (() => void)[]
  ) {
    const reply = await postJson({
      body,
      company,
      headers: jsonHeaders("2024-10-15"),
      path: "client/profiles/",
      signal: this.signal,
    });
    if (reply.status > 0 && !this.signal.aborted) {
      handle(reply);
    }
    for (const finish of finishers) {
      finish();
    }
  }
}
