import { readCookie } from "@ownside/core/cookies";

import type { Persistence } from "./persistence.js";
import { stored } from "./property-names.js";
import { isRecord, isText, textOf } from "./values.js";
import type { Properties, Value } from "./values.js";

/** PostHog forwards Meta's browser and click IDs, and sends each value once per person. */
interface Kind {
  property: string;
  cookie: string;
  name: string;
  pattern: RegExp;
}
const click: Kind = {
  cookie: "_fbc",
  name: stored.facebookClick,
  pattern: /^fb\.\d+\.\d+\.[\w-]+(?:\.[\w-]+)?$/u,
  property: "$fbc",
};
const browser: Kind = {
  cookie: "_fbp",
  name: stored.facebookBrowser,
  pattern: /^fb\.\d+\.\d+\.\d+$/u,
  property: "$fbp",
};
const clickId = /^[\w-]{1,400}$/u;

interface Saved {
  value: string;
  delivered: boolean;
}
const readSaved = (store: Persistence, kind: Kind): Saved | undefined => {
  const saved = store.get(kind.name);
  const value = isRecord(saved) ? textOf(saved.value) : textOf(saved);
  return value && kind.pattern.test(value)
    ? { delivered: isRecord(saved) && saved.delivered === true, value }
    : undefined;
};
const idIn = (value: string) => value.split(".")[3];
const timeIn = (value: string) => Number(value.split(".")[2]);

export interface FacebookUpdate {
  kind: Kind;
  value: string;
  pending: boolean;
}
interface Given {
  /** A value that the page set itself. */
  set: Properties;
  unset: readonly string[];
  /** The click ID in the URL of a new visit. */
  fbclid: string | undefined;
  readsCookies: boolean;
}

const findNew = (kind: Kind, saved: Saved | undefined, given: Given) => {
  const landed =
    kind === click && given.fbclid && clickId.test(given.fbclid)
      ? given.fbclid
      : undefined;
  const cookie = given.readsCookies ? readCookie(kind.cookie) : undefined;
  if (cookie && kind.pattern.test(cookie)) {
    const newer =
      !saved ||
      idIn(cookie) === idIn(saved.value) ||
      timeIn(cookie) > timeIn(saved.value);
    if (kind === browser || (landed ? idIn(cookie) === landed : newer)) {
      return cookie;
    }
  }
  if (landed && (!saved || idIn(saved.value) !== landed)) {
    return `fb.1.${Date.now()}.${landed}`;
  }
};

const save = (
  store: Persistence,
  kind: Kind,
  value: string,
  delivered: boolean
) => store.register({ [kind.name]: { delivered, value } });

/** Find IDs that this event could deliver, and remember new ones. */
export const updateFacebook = (store: Persistence, given: Given) =>
  [click, browser].flatMap((kind): FacebookUpdate[] => {
    store.refresh(kind.name);
    const saved = readSaved(store, kind);
    const own: Value = given.set[kind.property];
    const isSet = kind.property in given.set;
    if (
      given.unset.includes(kind.property) ||
      (isSet && !(isText(own) && kind.pattern.test(own)))
    ) {
      store.unregister(kind.name);
      return [];
    }
    const next = isText(own) ? own : findNew(kind, saved, given);
    if (next && next !== saved?.value) {
      save(store, kind, next, false);
      return [{ kind, pending: true, value: next }];
    }
    return saved
      ? [{ kind, pending: !saved.delivered, value: saved.value }]
      : [];
  });

export const confirmFacebook = (
  store: Persistence,
  delivered: readonly FacebookUpdate[]
) => {
  for (const { kind, value } of delivered) {
    store.refresh(kind.name);
    const saved = readSaved(store, kind);
    if (saved?.value === value && !saved.delivered) {
      save(store, kind, value, true);
    }
  }
};
