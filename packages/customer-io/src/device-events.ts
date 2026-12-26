import type { EventContext } from "@ownside/analytics-js/context";
import {
  fieldsOf,
  isNumber,
  isText,
  parseFields,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";

declare module "@ownside/analytics-js/client" {
  interface ClientEvents {
    /** A web push device event arrived, was refused or has to wait. */
    "webpush:device-delivery": [context: EventContext];
  }
}

export const deviceCreated = "Device Created or Updated";
export const deviceDeleted = "Device Deleted";
export const deviceDelivery = "webpush:device-delivery";

const accepted = new WeakSet<EventContext>();
const refused = new WeakSet<EventContext>();
/** The outcome of a device event, which the web push plugin acts on. */
export const outcomes = {
  accept: (context: EventContext) => accepted.add(context),
  isAccepted: (context: EventContext) => accepted.has(context),
  /** Refused for good, so another attempt cannot succeed. */
  isRefused: (context: EventContext) => refused.has(context),
  refuse: (context: EventContext) => refused.add(context),
};

const deviceOf = ({ event }: EventContext) => fieldsOf(event.context.device);
export const isDeviceEvent = (context: EventContext) =>
  context.event.type === "track" &&
  deviceOf(context).type === "web" &&
  [deviceCreated, deviceDeleted].includes(context.event.event ?? "");
const tokenOf = (context: EventContext) =>
  isDeviceEvent(context) ? textOf(deviceOf(context).token) : undefined;

interface Moment {
  seq?: number | undefined;
  timestamp: number;
}
interface Deletion extends Moment {
  /** Creations that this deletion replaced. */
  cancelled: string[];
  deletes: string[];
}
type Matcher = (context: EventContext) => boolean;

const momentOf = (context: EventContext): Moment => {
  const { webpush_event_ms: time, webpush_seq: seq } = deviceOf(context);
  return {
    seq: isNumber(seq) ? seq : undefined,
    timestamp: isNumber(time)
      ? time
      : new Date(context.event.timestamp ?? Number.NaN).getTime(),
  };
};
/** Negative when the first moment is earlier. */
const compare = (first: Moment, second: Moment) =>
  first.seq && second.seq && first.seq !== second.seq
    ? first.seq - second.seq
    : first.timestamp - second.timestamp;

const texts = (list: Fields[string]) =>
  Array.isArray(list) ? list.filter(isText) : [];
const parseDeletion = (text: string | null): Deletion | undefined => {
  const { cancelled, deletes, seq, timestamp } = parseFields(text) ?? {};
  return isNumber(timestamp)
    ? {
        cancelled: texts(cancelled),
        deletes: texts(deletes),
        seq: isNumber(seq) ? seq : undefined,
        timestamp,
      }
    : undefined;
};

/** Keeps a late "created" event from bringing a deleted device back. */
export class DeviceOrder {
  readonly #deletions = new Map<string, Deletion>();

  isStale(context: EventContext) {
    const token = tokenOf(context);
    if (!token || context.event.event !== deviceCreated) {
      return false;
    }
    const deletion = this.#read(token);
    return Boolean(
      deletion &&
      (compare(momentOf(context), deletion) < 0 ||
        deletion.cancelled.includes(context.id))
    );
  }

  /** Remember a deletion and withdraw the older creations that still wait. */
  supersede(
    context: EventContext,
    withdraw: (matches: Matcher) => EventContext[]
  ) {
    const token = tokenOf(context);
    if (!token || context.event.event !== deviceDeleted) {
      return;
    }
    const moment = momentOf(context);
    const previous = this.#read(token);
    if (
      previous &&
      (compare(moment, previous) < 0 || previous.deletes.includes(context.id))
    ) {
      return;
    }
    const withdrawn = withdraw(
      (other) =>
        tokenOf(other) === token &&
        other.event.event === deviceCreated &&
        compare(momentOf(other), moment) <= 0
    );
    const same =
      previous && compare(previous, moment) === 0 ? previous : undefined;
    const deletion: Deletion = {
      ...moment,
      cancelled: [...(same?.cancelled ?? []), ...withdrawn.map(({ id }) => id)],
      deletes: [...(same?.deletes ?? []), context.id],
    };
    this.#deletions.set(token, deletion);
    try {
      localStorage.setItem(
        `cio-webpush:deleted:${token}`,
        JSON.stringify(deletion)
      );
    } catch {
      // The browser can deny storage. The record in memory remains.
    }
  }

  #read(token: string) {
    try {
      const stored = parseDeletion(
        localStorage.getItem(`cio-webpush:deleted:${token}`)
      );
      if (stored) {
        return stored;
      }
    } catch {
      // The browser can deny storage.
    }
    return this.#deletions.get(token);
  }
}
