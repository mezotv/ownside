import { fieldsOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { randomText, wordHash } from "./hashes.js";
import type { SiteStorage } from "./storage.js";
import { pageAddress } from "./urls.js";

export const nowInSeconds = () => Math.floor(Date.now() / 1000);
/** A frequency of two hours means once per session. */
export const isSessionFrequency = (frequency: number) => frequency === 7200;

/** The session of 30 minutes that every visit to a page extends. */
export const createSession = (storage: SiteStorage) => {
  let value = "";
  let fresh = false;
  let landing = "";
  const extend = () => {
    const stored = storage.read("_dyjsession");
    fresh = !stored;
    if (stored) {
      value = stored;
    } else {
      value = randomText(8);
      landing = pageAddress();
    }
    storage.write("_dyjsession", value);
  };
  return {
    extend,
    get id() {
      return value;
    },
    get isNew() {
      return fresh;
    },
    get landing() {
      return landing;
    },
    /** The short session number that reports carry. */
    get number() {
      return String(1 + (Math.abs(wordHash(value)) % 100_000));
    },
  };
};
export type Session = ReturnType<typeof createSession>;

/** Counters behind conditions such as "days since the first visit". */
export const createCounters = (storage: SiteStorage, session: Session) => {
  let views = 0;
  let sessions = 0;
  const readAll = (): Fields => parseFields(storage.read("_dy_csc")) ?? {};
  const write = (name: string, value: Fields | number | string) =>
    storage.write(
      "_dy_csc",
      JSON.stringify({ ...readAll(), [name.toLowerCase()]: value })
    );
  const mark = (name: string) =>
    write(name, { pv: views, ses: sessions, ts: Date.now() });
  const countView = () => {
    views = (Number(readAll()._pv) || 0) + 1;
    write("_pv", views);
  };
  const countSession = () => {
    const stored = readAll();
    sessions = Number(stored._ses) || 0;
    if (stored._prev_ses !== session.id) {
      sessions += 1;
      write("_ses", sessions);
    }
    write("_prev_ses", session.id);
  };
  return {
    countSession,
    countView,
    mark,
    read(name: string) {
      const event = readAll()[name.toLowerCase()];
      const { pv, ses, ts } = fieldsOf(event);
      return event
        ? {
            pageviewsSince: views - Number(pv),
            sessionsSince: sessions - Number(ses),
            timeSince: Date.now() - Number(ts),
          }
        : null;
    },
    start() {
      countView();
      countSession();
      if (readAll().firstpv === undefined) {
        mark("firstPV");
      }
    },
  };
};
export type Counters = ReturnType<typeof createCounters>;
