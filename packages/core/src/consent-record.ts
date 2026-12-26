import { exposeGlobal } from "./client.js";

/** What Google Consent Mode knows about one signal. */
export interface ConsentRecordEntry {
  default?: boolean;
  /** The state of a signal that nobody has set. */
  implicit?: boolean;
  /** The signal waits for the choice of the visitor. */
  quiet?: boolean;
  region?: string;
  update?: boolean;
}
export interface ConsentChange {
  consentEventId?: number | undefined;
  consentPriorityId?: number | undefined;
}
type Listener = (change: ConsentChange) => void;

const implicitSignals = [
  "ad_storage",
  "analytics_storage",
  "ad_user_data",
  "ad_personalization",
];
const states = { denied: 2, granted: 1, implicit: 3, implicitDenied: 4 };
const stateOf = (given: boolean) => (given ? states.granted : states.denied);

/** Signal names can come from the page, so never look them up on the prototype. */
const findEntry = (
  entries: Readonly<Record<string, ConsentRecordEntry>>,
  name: string
) => (Object.hasOwn(entries, name) ? entries[name] : undefined);

const createRecord = () => {
  const entries: Record<string, ConsentRecordEntry> = Object.fromEntries(
    implicitSignals.map((name) => [name, { implicit: true }])
  );
  const listeners = new Set<{ listener: Listener; names: readonly string[] }>();
  return {
    accessedAny: false,
    accessedDefault: false,
    active: false,
    /** Hear about updates of these signals. */
    addListener(names: readonly string[], listener: Listener) {
      listeners.add({ listener, names });
    },
    entries,
    /** 1 and 2 stand for granted and denied, 3 and 4 for the same without a choice. */
    getConsentState(name: string) {
      const {
        default: fallback,
        implicit,
        update,
      } = findEntry(entries, name) ?? {};
      const given = update ?? fallback;
      if (given !== undefined) {
        return stateOf(given);
      }
      if (implicit === undefined) {
        return 0;
      }
      return implicit ? states.implicit : states.implicitDenied;
    },
    notifyListeners(names: readonly string[], change: ConsentChange) {
      for (const { listener, names: wanted } of listeners) {
        if (names.some((name) => wanted.includes(name))) {
          try {
            listener(change);
          } catch {
            // One listener must not stop the others.
          }
        }
      }
    },
    usedDeclare: false,
    usedDefault: false,
    usedImplicit: true,
    usedUpdate: false,
    waitPeriodTimedOut: false,
    wasSetLate: false,
  };
};
export type ConsentRecord = ReturnType<typeof createRecord>;

export interface ConsentRecordHost extends Window {
  google_tag_data?: { ics?: ConsentRecord };
}

/**
 * Show the state of Google Consent Mode where consent tools and tag debuggers look
 * for it, in `google_tag_data.ics`. A record of another Google tag stays in place.
 */
export const consentRecord = (
  signal: AbortSignal,
  host: ConsentRecordHost = window
) => {
  const record = createRecord();
  if (!signal.aborted) {
    const shared = host.google_tag_data ?? {};
    host.google_tag_data = shared;
    if (!shared.ics) {
      signal.addEventListener("abort", exposeGlobal(shared, "ics", record), {
        once: true,
      });
    }
  }
  const entryOf = (name: string) => {
    const entry = findEntry(record.entries, name) ?? {};
    // An assignment to "__proto__" would replace the prototype instead.
    Object.defineProperty(record.entries, name, {
      configurable: true,
      enumerable: true,
      value: entry,
      writable: true,
    });
    return entry;
  };
  return {
    /** A tag has asked for the state of a signal. */
    accessed() {
      record.accessedAny = true;
    },
    /** A default that applies to this visitor. */
    setDefault(
      name: string,
      granted: boolean,
      { region, waits = false }: { region?: string; waits?: boolean } = {}
    ) {
      record.wasSetLate ||= !record.usedDefault && record.accessedAny;
      record.active = true;
      record.usedDefault = true;
      const entry = entryOf(name);
      entry.default = granted;
      entry.quiet = waits;
      if (region) {
        entry.region = region;
      }
    },
    /** The signal no longer waits for the visitor. */
    settle(name: string, timedOut = false) {
      entryOf(name).quiet = false;
      record.waitPeriodTimedOut ||= timedOut;
    },
    update(changes: Record<string, boolean>) {
      record.wasSetLate ||=
        !record.usedDefault && !record.usedUpdate && record.accessedAny;
      record.active = true;
      record.usedUpdate = true;
      for (const [name, granted] of Object.entries(changes)) {
        Object.assign(entryOf(name), {
          update: granted,
          ...(entryOf(name).quiet !== undefined && { quiet: false }),
        });
      }
      record.notifyListeners(Object.keys(changes), {
        consentEventId: undefined,
        consentPriorityId: undefined,
      });
    },
  };
};
export type ConsentRecorder = ReturnType<typeof consentRecord>;
