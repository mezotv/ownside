import { later } from "@ownside/core/client";

import type { Account } from "./config.js";
import type { Session } from "./session.js";
import { keys } from "./storage.js";
import type { Storage } from "./storage.js";
import type { Track } from "./tracking.js";

const frame = "email-captured";
const retries = 2;
const pause = 2000;

interface Options {
  account: Account;
  session: () => Session;
  signal: AbortSignal;
  storage: Storage;
  track: Track;
  whenConnected: (task: () => void, name?: string) => void;
}

/** The address of the visitor, and the steps that tell others about it. */
export const createVisitorEmail = (options: Options) => {
  const { account, session, signal, storage, track, whenConnected } = options;
  let attempts = 0;
  const send = () => {
    const email = storage.get(keys.email);
    if (email) {
      session().send(frame, { email });
    }
  };
  const set = (email: string) => storage.set(keys.email, email);
  const step = (event: string, placement?: string) =>
    track(event, {
      metadata: {
        emailSettingType: account.preferences.emailEnforcement,
        ...(placement && { placement }),
      },
    });
  return {
    asked: (placement?: string) =>
      step("chat-email-capture-triggered", placement),
    get current() {
      return storage.get(keys.email) ?? "";
    },
    onRefused(type: string) {
      if (type === frame && attempts < retries) {
        attempts += 1;
        later(signal, pause, send);
      }
    },
    /** Add an address to the conversation. A later address replaces a waiting one. */
    report(email: string) {
      set(email);
      attempts = 0;
      whenConnected(send, frame);
    },
    set,
    taken: (placement?: string) => step("chat-email-captured", placement),
  };
};
