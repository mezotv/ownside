import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { tryBeacon } from "@ownside/core/transport";
import type { Fields } from "@ownside/core/values";

import type { Part } from "./embed-parts.js";

/** A visitor who does nothing for so long has left the form. */
const longestPause = 1_800_000;
const names = new Map([
  ["dataPrivacy", "dataPrivacy"],
  ["date", "date"],
  ["dropdownSelect", "dropdown"],
  ["email", "email"],
  ["file", "file"],
  ["multipleCheckbox", "multiCheckbox"],
  ["number", "number"],
  ["phoneNumber", "phone"],
  ["radioSelect", "radio"],
  ["reCaptcha2", "recaptcha"],
  ["reCaptcha3", "recaptcha"],
  ["singleCheckbox", "singleCheckbox"],
  ["text", "text"],
  ["textarea", "textarea"],
  ["url", "url"],
]);
const deviceOf = (width: number) => {
  if (width <= 640) {
    return "Mobile";
  }
  return width <= 1024 ? "Tablet" : "Desktop";
};
const networkOf = ({ connection }: SessionView["navigator"]) =>
  connection ? connection.effectiveType : "unknown";
/** What sessions use of the window of a form. */
interface SessionView extends EventTarget {
  document: EventTarget & { visibilityState: string };
  innerWidth: number;
  matchMedia: (query: string) => { matches: boolean };
  navigator: { connection?: { effectiveType?: string }; onLine: boolean };
  performance: {
    getEntriesByType: (type: string) => readonly { toJSON: () => Fields }[];
    now: () => number;
  };
}
const contrasts = ["more", "less", "custom"] as const;
const preferencesOf = (view: SessionView) => {
  const matches = (query: string) => view.matchMedia(`(${query})`).matches;
  return {
    forcedColors: matches("forced-colors: active"),
    prefersContrast:
      contrasts.find((name) => matches(`prefers-contrast: ${name}`)) ??
      "no_preference",
    prefersReducedMotion: matches("prefers-reduced-motion: reduce"),
  };
};

interface Stay {
  count: number;
  since: number | undefined;
  time: number;
}
/** Adds up how long the visitor stays with something. */
const createStays = <Key>() => {
  const stays = new Map<Key, Stay>();
  const of = (key: Key) => {
    const stay = stays.get(key) ?? { count: 0, since: undefined, time: 0 };
    stays.set(key, stay);
    return stay;
  };
  const leave = (key: Key) => {
    const stay = stays.get(key);
    if (stay?.since !== undefined) {
      stay.time += performance.now() - stay.since;
      stay.since = undefined;
    }
  };
  return {
    enter(key: Key) {
      const stay = of(key);
      stay.count += 1;
      stay.since = performance.now();
    },
    finish() {
      for (const key of stays.keys()) {
        leave(key);
      }
      return [...stays].map(([key, { count, time }]) => ({
        count,
        key,
        timeSpentMs: Math.round(time),
      }));
    },
    leave,
    note: of,
  };
};
interface Session {
  fields: ReturnType<typeof createStays<string>>;
  highest: number;
  id: string;
  last: string;
  started: number;
  step: number;
  steps: ReturnType<typeof createStays<number>>;
}
export interface SessionHost {
  facts: Fields;
  /** Whether the account wants reports, and the visitor permits them. */
  isWanted: () => boolean;
  /** Pass the ID of a session on with the answers. */
  note: (id: string) => void;
  parts: readonly Part[];
  position: () => { index: number; total: number };
  signal: AbortSignal;
  url: string;
  view: SessionView;
}
/** Tells HubSpot how long visitors spend on the questions, but not what they answer. */
export const createSessions = ({
  facts,
  isWanted,
  note,
  parts,
  position,
  signal,
  url,
  view,
}: SessionHost) => {
  const kinds = new Map(parts.map(({ kind, name }) => [name, kind]));
  const readyTime = view.performance.now();
  let session: Session | undefined;
  let stop: (() => void) | undefined;

  const finish = (outcome: "ABANDONED" | "SUBMITTED") => {
    if (!session) {
      return;
    }
    const { fields, highest, id, last, started, steps } = session;
    session = undefined;
    stop?.();
    const times: Fields =
      view.performance.getEntriesByType("navigation")[0]?.toJSON() ?? {};
    const body = JSON.stringify({
      ...facts,
      a11y: preferencesOf(view),
      composition: Object.fromEntries(
        parts.flatMap(({ kind }) => {
          const name = names.get(kind);
          return name ? [[name, true]] : [];
        })
      ),
      device: deviceOf(view.innerWidth),
      durationMs: Math.round(performance.now() - started),
      effectiveNetworkType: networkOf(view.navigator),
      fields: fields.finish().map(({ count, key, timeSpentMs }) => ({
        focusCount: count,
        name: key,
        timeSpentMs,
        type: kinds.get(key),
      })),
      lastActiveField: last,
      maxStepReached: highest,
      outcome,
      performance: {
        domInteractiveMs: times.domInteractive ?? -1,
        formReadyMs: readyTime,
        formRenderedMs: readyTime,
        pageLoadMs: times.loadEventEnd ?? -1,
      },
      renderContext: "framed",
      sessionId: id,
      steps: steps
        .finish()
        .toSorted((one, other) => one.key - other.key)
        .map(({ key, timeSpentMs }) => ({ index: key, timeSpentMs })),
      totalSteps: position().total,
    });
    const headers = { "Content-Type": "text/plain" };
    if (!tryBeacon(url, new Blob([body], { type: headers["Content-Type"] }))) {
      void quietly(
        fetch(url, {
          body,
          headers,
          keepalive: true,
          method: "POST",
          mode: "no-cors",
        })
      );
    }
  };
  const abandon = () => finish("ABANDONED");
  /** The session of the visitor, which begins with the first question. */
  const running = (name: string) => {
    if (!isWanted() || !names.has(kinds.get(name) ?? "")) {
      return;
    }
    if (!session) {
      const { index } = position();
      session = {
        fields: createStays(),
        highest: index,
        id: crypto.randomUUID(),
        last: "",
        started: performance.now(),
        step: index,
        steps: createStays(),
      };
      session.steps.enter(index);
      note(session.id);
    }
    stop?.();
    stop = later(signal, longestPause, abandon);
    session.last = name;
    return session;
  };
  view.addEventListener("pagehide", abandon, { signal });
  view.document.addEventListener(
    "visibilitychange",
    () => {
      if (view.document.visibilityState === "hidden") {
        abandon();
      }
    },
    { signal }
  );
  return {
    blur: (name: string) => session?.fields.leave(name),
    change(name: string) {
      running(name)?.fields.note(name);
    },
    focus(name: string) {
      running(name)?.fields.enter(name);
    },
    follow() {
      const { index } = position();
      if (session && session.step !== index) {
        session.steps.leave(session.step);
        session.steps.enter(index);
        session.step = index;
        session.highest = Math.max(session.highest, index);
      }
    },
    submitted: () => finish("SUBMITTED"),
  };
};
