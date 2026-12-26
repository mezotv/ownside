import type { WorkerScope } from "./worker-scope.js";

/** Name of the background sync that sends the remaining reports. */
export const syncTag = "cio-webpush-metrics";
const databaseName = "cio-webpush-metrics";
const lifetime = 604_800_000;
const mostWaiting = 100;
const mostRecords = 1000;
const firstDelay = 30_000;
const longestDelay = 3_600_000;

interface Report {
  action?: string;
  delivery_id: string;
  device_id: string;
  event: "delivered" | "opened";
  timestamp: number;
}
interface StoredReport {
  attempts: number;
  body: Report;
  created: number;
  /** A finished report stays for a while so that it is not sent twice. */
  done: boolean;
  key: string;
  nextAttempt: number;
  url: string;
}

const warn = (error: string | Error) =>
  console.warn("Customer.io web push report failed:", error);
const failure = <Reason>(reason: Reason) =>
  reason instanceof Error ? reason : new Error(String(reason));
const backoff = (attempts: number) =>
  Math.min(longestDelay, firstDelay * 2 ** (attempts - 1));

const post = async (url: string, body: Report) =>
  await fetch(url, {
    body: JSON.stringify(body),
    method: "POST",
    signal: AbortSignal.timeout(10_000),
  });

const open = async (factory: IDBFactory) => {
  const { promise, reject, resolve } = Promise.withResolvers<IDBDatabase>();
  const request = factory.open(databaseName, 1);
  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore("events", { keyPath: "key" });
  });
  request.addEventListener("success", () => resolve(request.result));
  request.addEventListener("error", () => reject(request.error));
  return await promise;
};

/** A delivery is reported before the click on the same notification. */
const isBlocked = (
  { body, url }: StoredReport,
  records: readonly StoredReport[]
) =>
  body.event === "opened" &&
  records.some(
    (other) =>
      !other.done &&
      other.url === url &&
      other.body.event === "delivered" &&
      other.body.delivery_id === body.delivery_id &&
      other.body.device_id === body.device_id
  );

/** Reports deliveries and clicks. They survive a worker that stops too early. */
export class WorkerReports {
  #database: Promise<IDBDatabase> | undefined;
  readonly #scope: WorkerScope;
  readonly #sendsAlways: boolean;
  #tail: Promise<boolean> = Promise.resolve(false);

  constructor(scope: WorkerScope, sendsAlways: boolean) {
    this.#scope = scope;
    this.#sendsAlways = sendsAlways;
  }

  async add(url: string, body: Report) {
    const key = JSON.stringify([
      url,
      body.delivery_id,
      body.event,
      body.device_id,
    ]);
    try {
      await this.#update((store, records, now) => {
        if (records.some((record) => record.key === key)) {
          return;
        }
        const waiting = records.filter(({ done }) => !done);
        let oldest: StoredReport | undefined;
        if (waiting.length >= mostWaiting) {
          [oldest] = waiting;
        } else if (records.length >= mostRecords) {
          oldest = records.find(({ done }) => done) ?? records[0];
        }
        if (oldest) {
          store.delete(oldest.key);
        }
        const record: StoredReport = {
          attempts: 0,
          body,
          created: now,
          done: false,
          key,
          nextAttempt: now,
          url,
        };
        store.put(record);
      });
    } catch (error) {
      warn(failure(error));
      await post(url, body);
      return;
    }
    await this.send();
  }

  /** Send what is due. The result tells whether a report failed and remains. */
  send(schedulesSync = true) {
    const previous = this.#tail;
    const run = async () => {
      await previous;
      try {
        return (await this.#hasWork()) && (await this.#flush(schedulesSync));
      } catch (error) {
        warn(failure(error));
        return false;
      }
    };
    this.#tail = run();
    return this.#tail;
  }

  /** Do not create a database on sites that never report anything. */
  async #hasWork() {
    const { indexedDB } = this.#scope;
    const { databases }: Partial<IDBFactory> = indexedDB;
    if (this.#sendsAlways || !databases) {
      return true;
    }
    const existing = await indexedDB.databases();
    return existing.some(({ name }) => name === databaseName);
  }

  async #update<Result>(
    change: (
      store: IDBObjectStore,
      records: StoredReport[],
      now: number
    ) => Result
  ) {
    this.#database ??= open(this.#scope.indexedDB);
    let database: IDBDatabase;
    try {
      database = await this.#database;
    } catch (error) {
      this.#database = undefined;
      throw error;
    }
    const { promise, reject, resolve } = Promise.withResolvers<Result>();
    // One transaction keeps two workers from sending the same report.
    const transaction = database.transaction("events", "readwrite");
    const store = transaction.objectStore("events");
    const request: IDBRequest<StoredReport[]> = store.getAll();
    request.addEventListener("success", () => {
      const now = Date.now();
      const records = request.result.toSorted(
        (first, second) => first.created - second.created
      );
      const kept = records.filter(({ created }) => now - created < lifetime);
      for (const { created, key } of records) {
        if (now - created >= lifetime) {
          store.delete(key);
        }
      }
      const result = change(store, kept, now);
      transaction.addEventListener("complete", () => resolve(result));
    });
    const fail = () => reject(transaction.error);
    transaction.addEventListener("abort", fail);
    transaction.addEventListener("error", fail);
    return await promise;
  }

  async #next(attempted: ReadonlySet<string>) {
    return await this.#update((store, records, now) => {
      const due = records.find(
        (record) =>
          !record.done &&
          !attempted.has(record.key) &&
          record.nextAttempt <= now &&
          !isBlocked(record, records)
      );
      if (!due) {
        return;
      }
      const attempts = due.attempts + 1;
      const taken = { ...due, attempts, nextAttempt: now + backoff(attempts) };
      store.put(taken);
      return taken;
    });
  }

  async #flush(schedulesSync: boolean) {
    const attempted = new Set<string>();
    let failed = false;
    while (attempted.size < mostWaiting) {
      // oxlint-disable-next-line no-await-in-loop -- Reports keep their order.
      const report = await this.#next(attempted);
      if (!report) {
        break;
      }
      attempted.add(report.key);
      // oxlint-disable-next-line no-await-in-loop -- Reports keep their order.
      failed = !(await this.#deliver(report)) || failed;
    }
    const waits = await this.#update((_store, records) =>
      records.some(({ done }) => !done)
    );
    if (waits && schedulesSync) {
      try {
        await this.#scope.registration.sync?.register(syncTag);
      } catch {
        // Without background sync, the next push or click sends the rest.
      }
    }
    return waits && failed;
  }

  async #deliver({ attempts, body, key, url }: StoredReport) {
    try {
      const { ok, status } = await post(url, body);
      const refused =
        status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (!ok && !refused) {
        throw new Error(`HTTP ${status}`);
      }
      await this.#update((store, records) => {
        const current = records.find((record) => record.key === key);
        if (current) {
          store.put({ ...current, done: true });
        }
      });
      return true;
    } catch (error) {
      await this.#update((store, records, now) => {
        const current = records.find((record) => record.key === key);
        if (current && !current.done && current.attempts === attempts) {
          store.put({ ...current, nextAttempt: now + backoff(attempts) });
        }
      });
      warn(failure(error));
      return false;
    }
  }
}
