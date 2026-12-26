import type { AnalyticsEvent } from "@ownside/analytics-js/context";
import { identityStorage } from "@ownside/analytics-js/identity";
import type { IdentityOptions } from "@ownside/analytics-js/identity";
import type {
  CookieOptions,
  LayeredStorage,
} from "@ownside/analytics-js/stores";
import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

const sessionKey = "htjs_sesh";
const historyKey = "htjs_sesh_history";
export const sessionKeys = [sessionKey, historyKey];
const standardTimeout = 1_800_000;

export interface SessionOptions {
  /** Start sessions without a call. It defaults to on. */
  autoTrack?: boolean;
  /** Describe the session in every event, with its number and first event. */
  enrich?: boolean;
  /** Inactivity in milliseconds that ends an automatic session. */
  timeout?: number;
}
type Id = string | number;
interface History extends Fields {
  previousSessionId: Id | null;
  sessionIndex: number;
}
/** The stored form, which the vendor's own script also reads. */
interface Session extends Fields {
  autoTrack?: boolean;
  enrichment?: Fields | undefined;
  expiresAt?: number;
  id: Id;
  manualTrack?: boolean;
  pendingEnrichment?: History;
  sessionIndex?: number;
  sessionStart?: boolean;
  timeout?: number;
}

const isId = (value: Value): value is Id => isText(value) || isNumber(value);
const parseHistory = (value: Value): History | undefined => {
  if (!isFields(value)) {
    return undefined;
  }
  const { previousSessionId, sessionIndex } = value;
  return {
    ...value,
    previousSessionId: isId(previousSessionId) ? previousSessionId : null,
    sessionIndex: isNumber(sessionIndex) ? sessionIndex : 0,
  };
};
const parseSession = (value: Value): Session | undefined => {
  if (!isFields(value) || !isId(value.id)) {
    return undefined;
  }
  // SAFETY: The identifier was checked. Other fields come from this module.
  return { ...value } as Session;
};

const isoDate =
  /^(?<day>(?:[+-]\d{6}|\d{4})-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/u;
/** Accept a date or ISO text that names a real day. */
const isoTime = (value: Value) => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  const day = isText(value) ? isoDate.exec(value)?.groups?.day : undefined;
  if (!day || !isText(value)) {
    return;
  }
  const time = new Date(day);
  return !Number.isNaN(time.getTime()) &&
    time.toISOString().startsWith(`${day}T`)
    ? value
    : undefined;
};

const automaticSession = (timeout = standardTimeout): Session => {
  if (timeout < 10_000) {
    console.warn(
      "Session timeouts of less than 10 seconds are not recommended"
    );
  }
  const id = Date.now();
  return {
    autoTrack: true,
    expiresAt: id + timeout,
    id,
    sessionStart: true,
    timeout,
  };
};
const manualSession = (id: Id | undefined): Session => {
  const text = String(id ?? "");
  return {
    id: id && !text.startsWith("-") && text.length >= 10 ? id : Date.now(),
    manualTrack: true,
    sessionStart: true,
  };
};

/** Apply the default only when the page set nothing about automatic sessions. */
export const sessionOptions = (options?: SessionOptions): SessionOptions =>
  !options ||
  (options.enrich !== undefined &&
    options.autoTrack === undefined &&
    options.timeout === undefined)
    ? { ...options, autoTrack: true }
    : options;

/**
 * A reset of the group clears the session in the group's own stores. The page
 * still remembers the number of the last session, but the next page does not.
 */
export const forgetSessions = (stores: LayeredStorage) => {
  stores.clear(historyKey);
  stores.clear(sessionKey);
};

/** Groups events into visits. The state lives next to the user's identifiers. */
export class Sessions {
  readonly #disabled: boolean;
  readonly #options: SessionOptions;
  readonly #stores: LayeredStorage;

  constructor(
    options: SessionOptions | undefined,
    identity: IdentityOptions,
    cookie: CookieOptions | undefined,
    signal: AbortSignal
  ) {
    this.#options = sessionOptions(options);
    this.#disabled = identity.disable ?? false;
    this.#stores = identityStorage(identity, cookie, { signal });
  }

  get id(): Id | null {
    const session = this.#stores.getAndSync(sessionKey);
    return parseSession(session)?.id ?? null;
  }

  /** Start a session that lasts until it is ended. */
  start(id?: Id) {
    if (this.#disabled) {
      return;
    }
    const session = manualSession(id);
    if (this.#options.enrich) {
      session.pendingEnrichment = this.#nextHistory(this.#read());
    }
    this.#stores.clear(sessionKey);
    this.#stores.set(sessionKey, session);
    this.#stores.clear(historyKey);
  }

  end() {
    const session = this.#read();
    if (!this.#options.enrich) {
      this.#stores.clear(historyKey);
    } else if (session) {
      this.#stores.set(historyKey, this.#nextHistory(session));
    }
    this.#stores.clear(sessionKey);
  }

  /** Continue or start a session and describe it in the event. */
  readonly complete = (event: AnalyticsEvent) => {
    const session = this.#disabled ? undefined : this.#update(event);
    if (!session) {
      return;
    }
    const { enrichment, id, sessionStart } = session;
    const started: Fields = sessionStart ? { sessionStart: true } : {};
    event.context = { ...event.context, sessionId: id, ...started };
    if (this.#options.enrich && enrichment) {
      event.context.session = { ...enrichment, sessionId: id, ...started };
    }
  };

  #read() {
    return parseSession(this.#stores.get(sessionKey));
  }

  #nextHistory(session: Session | undefined): History {
    if (!session) {
      return (
        parseHistory(this.#stores.get(historyKey)) ?? {
          previousSessionId: null,
          sessionIndex: 0,
        }
      );
    }
    const { enrichment, id, pendingEnrichment, sessionStart } = session;
    if (sessionStart && pendingEnrichment) {
      return pendingEnrichment;
    }
    const index = fieldsOf(enrichment).sessionIndex ?? session.sessionIndex;
    return {
      previousSessionId: id,
      sessionIndex: (isNumber(index) ? index : -1) + 1,
    };
  }

  #update(event: AnalyticsEvent) {
    const stored = parseSession(this.#stores.getAndSync(sessionKey));
    const { autoTrack, timeout } = this.#options;
    if (!stored && !autoTrack) {
      return;
    }
    const expired =
      stored?.autoTrack && Date.now() > (stored.expiresAt ?? Number.NaN);
    if (!stored || expired) {
      const session = automaticSession(timeout);
      this.#describe(session, this.#nextHistory(stored), event);
      this.#save(session);
      this.#stores.clear(historyKey);
      return session;
    }
    const { pendingEnrichment, ...session } = stored;
    const started = Boolean(session.manualTrack && session.sessionStart);
    if (started && pendingEnrichment) {
      this.#describe(session, pendingEnrichment, event);
    }
    session.sessionStart = false;
    if (session.autoTrack) {
      session.expiresAt = Date.now() + (session.timeout ?? Number.NaN);
    }
    this.#save(session);
    return { ...session, sessionStart: started };
  }

  /** Number the session and remember the event that opened it. */
  #describe(session: Session, history: History, event: AnalyticsEvent) {
    if (!this.#options.enrich) {
      return;
    }
    const firstEventTimestamp = isoTime(event.timestamp);
    if (firstEventTimestamp) {
      session.enrichment = {
        ...history,
        eventIndex: 0,
        firstEventId: event.messageId,
        firstEventTimestamp,
      };
    } else {
      session.sessionIndex = history.sessionIndex;
    }
  }

  /** Store the number that the next event gets. */
  #save(session: Session) {
    const { enrichment } = session;
    const index = enrichment?.eventIndex;
    this.#stores.set(
      sessionKey,
      this.#options.enrich && isPresent(enrichment)
        ? {
            ...session,
            enrichment: {
              ...enrichment,
              eventIndex: (isNumber(index) ? index : 0) + 1,
            },
          }
        : session
    );
  }
}
