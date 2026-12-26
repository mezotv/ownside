import {
  fieldsOf,
  isNumber,
  isText,
  parseFields,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";

/** Orders the events of one device. */
export interface Stamp {
  webpush_event_ms: number;
  webpush_seq: number;
}
export interface PendingDelete extends Stamp {
  attempts?: number | undefined;
  nextAttempt?: number | undefined;
}
/** What Customer.io knows about the subscription of this browser. */
export interface DeviceRecord {
  /** The attributes that Customer.io accepted last. */
  attributesFingerprint?: string | undefined;
  endpoint: string;
  pendingCreate?: Stamp | undefined;
  pendingDelete?: PendingDelete | undefined;
  /** False until Customer.io accepts the device. */
  registered?: false | undefined;
  userId: string | null;
}

const prefix = "cio-webpush:";
/** The path of the worker says nothing about the visitor. */
const workerPrefix = `${prefix}worker:`;

const readLocal = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeLocal = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // The browser can deny storage.
  }
};

/** Delete what this browser knows about its device and the visitor. */
export const forgetDevices = () => {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix) && !key.startsWith(workerPrefix)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // The browser can deny storage.
  }
};

const parseStamp = (value: Fields[string]): Stamp | undefined => {
  const { webpush_event_ms: time, webpush_seq: seq } = fieldsOf(value);
  return isNumber(time) && isNumber(seq)
    ? { webpush_event_ms: time, webpush_seq: seq }
    : undefined;
};
const parseRecord = (text: string): DeviceRecord | undefined => {
  if (!text.startsWith("{")) {
    // An early version stored only the address of the subscription.
    return { endpoint: text, userId: null };
  }
  const fields = parseFields(text);
  if (!fields || !isText(fields.endpoint)) {
    return undefined;
  }
  const deletion = parseStamp(fields.pendingDelete);
  const { attempts, nextAttempt } = fieldsOf(fields.pendingDelete);
  return {
    attributesFingerprint: textOf(fields.attributesFingerprint),
    endpoint: fields.endpoint,
    pendingCreate: parseStamp(fields.pendingCreate),
    pendingDelete: deletion && {
      ...deletion,
      attempts: isNumber(attempts) ? attempts : undefined,
      nextAttempt: isNumber(nextAttempt) ? nextAttempt : undefined,
    },
    registered: fields.registered === false ? false : undefined,
    userId: textOf(fields.userId) ?? null,
  };
};

const pathOf = (workerUrl: string) =>
  new URL(workerUrl, location.href).pathname;

/** Stores the device for the worker in use. A page can move to another worker. */
export class DeviceStore {
  workerUrl: string;
  #memory: DeviceRecord | undefined;
  #moves = 0;
  readonly #signal: AbortSignal;
  readonly #workerKey: string;

  constructor(workerUrl: string, signal: AbortSignal) {
    this.#signal = signal;
    this.#workerKey = `${workerPrefix}${pathOf(workerUrl)}`;
    this.workerUrl = readLocal(this.#workerKey) ?? workerUrl;
  }

  get #key() {
    return `${prefix}${pathOf(this.workerUrl)}`;
  }

  read(): DeviceRecord | undefined {
    const stored = readLocal(this.#key);
    if (stored) {
      this.#memory = parseRecord(stored);
    }
    return this.#memory;
  }

  write(record: DeviceRecord) {
    this.#memory = record;
    // A task that ends after the client must not store the visitor again.
    if (!this.#signal.aborted) {
      writeLocal(this.#key, JSON.stringify(record));
    }
  }

  forget() {
    this.#memory = undefined;
    writeLocal(this.#key, null);
  }

  /** Take the record along to another worker. The result moves it back. */
  move(workerUrl: string) {
    const { workerUrl: previous } = this;
    const previousKey = this.#key;
    const previousStored = readLocal(this.#workerKey);
    const record = this.read();
    this.#moves += 1;
    const move = this.#moves;
    this.workerUrl = workerUrl;
    const key = this.#key;
    writeLocal(this.#workerKey, workerUrl);
    const taken = record && !readLocal(key) ? JSON.stringify(record) : null;
    if (record && taken) {
      this.write(record);
    }
    return () => {
      if (key === previousKey || move !== this.#moves) {
        return false;
      }
      if (taken && readLocal(key) === taken) {
        writeLocal(key, null);
      }
      writeLocal(this.#workerKey, previousStored);
      this.workerUrl = previous;
      return true;
    };
  }
}

const counters = new Map<string, number>();
/** Count up for one subscription, across tabs and page loads. */
export const nextStamp = async (
  endpoint: string,
  signal: AbortSignal
): Promise<Stamp> => {
  const count = () => {
    const key = `${prefix}seq:${endpoint}`;
    const stored = Number(readLocal(key));
    const last = Math.max(
      counters.get(endpoint) ?? 0,
      Number.isSafeInteger(stored) ? stored : 0
    );
    const seq = Math.max(last + 1, Date.now());
    counters.set(endpoint, seq);
    if (!signal.aborted) {
      writeLocal(key, String(seq));
    }
    return { webpush_event_ms: Date.now(), webpush_seq: seq };
  };
  // Older browsers have no locks.
  const { locks }: { locks?: LockManager } = navigator;
  return locks ? await locks.request(`${prefix}${endpoint}`, count) : count();
};
