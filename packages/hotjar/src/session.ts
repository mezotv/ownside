import { every, later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createCookie } from "./cookies.js";
import type { Cookie } from "./cookies.js";
import { names } from "./names.js";
import type { Site } from "./settings.js";
import { decodeText, encodeText } from "./text.js";

const hour = 60 * 60 * 1000;
const longestSession = 4 * hour;
const activityInterval = 30_000;

const load = (cookie: Cookie) => {
  const raw = cookie.get();
  return raw ? parseFields(decodeText(raw)) : undefined;
};
const save = (cookie: Cookie, value: Fields) =>
  cookie.set(encodeText(JSON.stringify(value)));

/** Hotjar derives the ID from a random UUID, which leaves a random version 5 UUID. */
const newVisitorId = () => {
  const id = randomId();
  return `${id.slice(0, 14)}5${id.slice(15)}`;
};

/** The visitor ID lasts a year. `existing` tells whether this is the first visit. */
export const createVisitor = (siteId: number, domain: string) => {
  const cookie = createCookie(names.visitor(siteId), { domain });
  const stored = load(cookie);
  const id = textOf(stored?.id) ?? newVisitorId();
  save(cookie, {
    created: numberOf(stored?.created) ?? Date.now(),
    existing: stored !== undefined,
    id,
  });
  return { existing: stored !== undefined, id };
};

export interface Session {
  counted: boolean | undefined;
  created: number;
  firstSeen: boolean;
  id: string;
  inSample: boolean;
  recording: boolean;
  rejected: boolean;
  resumed: boolean;
}

const bit = (value: boolean) => (value ? 1 : 0);
const flag = (value: Value) =>
  value === 0 || value === 1 ? value === 1 : undefined;
const pack = (session: Session, beta: boolean): Fields => ({
  c: session.created,
  fs: bit(session.firstSeen),
  id: session.id,
  r: bit(session.recording),
  s: bit(session.inSample),
  sb: bit(beta),
  se: bit(session.resumed),
  sp: session.counted === undefined ? undefined : bit(session.counted),
  sr: bit(session.rejected),
});
const unpack = (raw: Fields | undefined): Session | undefined => {
  const created = numberOf(raw?.c);
  const id = textOf(raw?.id);
  if (!raw || !created || id === undefined) {
    return;
  }
  return {
    counted: flag(raw.sp),
    created,
    firstSeen: Boolean(raw.fs),
    id,
    inSample: Boolean(raw.s),
    recording: Boolean(raw.r),
    rejected: Boolean(raw.sr),
    resumed: Boolean(raw.se),
  };
};

const activity = [
  "click",
  "mousemove",
  "keypress",
  "scroll",
  "visibilitychange",
] as const;

/** Sessions end after 30 idle minutes or four hours, whichever comes first. */
export const createSessions = (
  site: Site,
  domain: string,
  signal: AbortSignal
) => {
  const cookie = createCookie(names.session(site.siteId), {
    domain,
    seconds: hour / 2 / 1000,
  });
  const beta = site.features.has("sessionizer_beta_enabled");
  const chance = Math.random();
  let current: Session | undefined;
  let refreshing = false;
  let ended = false;

  const inSample = () => {
    const forced = new URLSearchParams(location.search).get(
      "hjIncludeInSessionSample"
    );
    if (forced === "0" || forced === "1") {
      return forced === "1";
    }
    if (current) {
      return current.inSample;
    }
    const rate = site.sampleRate;
    return Boolean(
      rate && site.continuousCapture && (rate === 1 || (chance || 1) <= rate)
    );
  };
  const update = (changes: Partial<Session>) => {
    const base = current ?? unpack(load(cookie));
    if (base) {
      current = { ...base, ...changes };
      save(cookie, pack(current, beta));
    }
  };
  const clear = () => {
    current = undefined;
    cookie.clear();
  };

  const refresh = () => {
    refreshing = false;
    const left = (current?.created ?? Date.now()) + longestSession - Date.now();
    if (left < hour / 2) {
      // The recording goes on. The next page view begins another session.
      later(signal, Math.max(left, 0), () => cookie.clear());
    }
    ended = left <= 0;
    if (!ended) {
      cookie.refresh();
    }
  };
  const onActivity = () => {
    if (!refreshing && !ended) {
      refreshing = true;
      later(signal, activityInterval, refresh);
    }
  };
  for (const name of activity) {
    document.addEventListener(name, onActivity, { signal });
  }

  return {
    get beta() {
      return beta;
    },
    clear,
    get current() {
      return current;
    },
    /** Continue the stored session or begin one. A resumed session replaces an idle one. */
    register(resumed: boolean) {
      const stored = unpack(load(cookie));
      current = stored ? (current ?? stored) : undefined;
      if (current && current.created + longestSession < Date.now()) {
        current = undefined;
      }
      if (current) {
        const included = inSample();
        if (included !== current.inSample) {
          update({ inSample: included });
        }
        return;
      }
      current = {
        counted: undefined,
        created: Date.now(),
        firstSeen: false,
        id: randomId(),
        inSample: inSample(),
        recording: false,
        rejected: false,
        resumed,
      };
      save(cookie, pack(current, beta));
    },
    update,
  };
};
export type Sessions = ReturnType<typeof createSessions>;

const viewportKey = names.viewport;
const activeKey = "hjActiveViewportIds";
interface Active {
  expireTimestamp: number;
  id: string;
}
const readActive = () => {
  const list: Active[] = [];
  for (const entry of listOf(
    parseValue(readStorage("localStorage", activeKey))
  )) {
    const { expireTimestamp, id } = fieldsOf(entry);
    const expires = numberOf(expireTimestamp);
    const name = textOf(id);
    if (expires !== undefined && name !== undefined) {
      list.push({ expireTimestamp: expires, id: name });
    }
  }
  return list;
};
const writeActive = (list: readonly Active[]) =>
  writeStorage(
    "localStorage",
    activeKey,
    list.length > 0 ? JSON.stringify(list) : null
  );

/**
 * Name this tab. Duplicating a tab copies its session storage, so an ID that
 * another open tab still uses is replaced.
 */
export const createViewport = (signal: AbortSignal) => {
  const open = readActive().filter(
    ({ expireTimestamp }) => expireTimestamp > Date.now()
  );
  const stored = readStorage("sessionStorage", viewportKey);
  const id =
    stored && !open.some((entry) => entry.id === stored) ? stored : randomId();
  writeStorage("sessionStorage", viewportKey, id);
  writeActive([...open, { expireTimestamp: Date.now() + 6 * hour, id }]);
  const leave = () =>
    writeActive(readActive().filter((entry) => entry.id !== id));
  window.addEventListener("pagehide", leave, { signal });
  signal.addEventListener("abort", leave, { once: true });
  return id;
};

/** Keep a cookie alive while the page stays open. */
export const keepAlive = (
  signal: AbortSignal,
  cookie: Cookie,
  interval: number
) => every(signal, interval, () => cookie.refresh());
