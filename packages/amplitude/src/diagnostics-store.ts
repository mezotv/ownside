import type { Fields } from "@ownside/core/values";

export interface Totals {
  count: number;
  max: number;
  min: number;
  sum: number;
}
export interface DiagnosticEvent {
  event_name: string;
  event_properties: Fields;
  time: number;
}
interface Entry<Item> {
  key: string;
  value: Item;
}
export interface Saved {
  counters: Record<string, number>;
  events: DiagnosticEvent[];
  histograms: Record<string, Totals>;
  tags: Record<string, string>;
}
type Area = "counters" | "events" | "histograms" | "internal" | "tags";
const areas: Area[] = ["counters", "events", "histograms", "internal", "tags"];
const lastFlushKey = "last_flush_timestamp";
const maximumEvents = 10;

const answer = <Result>(operation: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  operation.addEventListener("success", () => resolve(operation.result));
  operation.addEventListener("error", () => reject(operation.error));
  return promise;
};
const createAreas = (database: IDBDatabase) => {
  for (const keyed of ["tags", "counters", "histograms", "internal"]) {
    database.createObjectStore(keyed, { keyPath: "key" });
  }
  const events = database.createObjectStore("events", {
    autoIncrement: true,
    keyPath: "id",
  });
  events.createIndex("time_idx", "time", { unique: false });
};
const open = (name: string) => {
  const request = indexedDB.open(name, 1);
  request.addEventListener("upgradeneeded", () => createAreas(request.result));
  return answer(request);
};
const record = <Item>(entries: Entry<Item>[]): Record<string, Item> =>
  Object.fromEntries(entries.map(({ key, value }) => [key, value]));
const combine = (known: Totals | undefined, added: Totals): Totals =>
  known
    ? {
        count: known.count + added.count,
        max: Math.max(known.max, added.max),
        min: Math.min(known.min, added.min),
        sum: known.sum + added.sum,
      }
    : added;

/** Counters of several pages in the database that Amplitude's own SDK uses. */
export class DiagnosticsStore {
  readonly #name: string;
  #database: Promise<IDBDatabase> | undefined;

  constructor(apiKey: string) {
    this.#name = `AMP_diagnostics_${apiKey.slice(0, 10)}`;
  }

  async #access(mode: IDBTransactionMode) {
    this.#database ??= open(this.#name);
    const database = await this.#database;
    return database.transaction(areas, mode);
  }

  async lastFlush() {
    const transaction = await this.#access("readonly");
    const entry: Entry<string> | undefined = await answer(
      transaction.objectStore("internal").get(lastFlushKey)
    );
    return entry && (Math.trunc(Number(entry.value)) || undefined);
  }
  async setLastFlush(time: number) {
    const transaction = await this.#access("readwrite");
    transaction
      .objectStore("internal")
      .put({ key: lastFlushKey, value: String(time) });
  }

  async save({ counters, events, histograms, tags }: Saved) {
    const transaction = await this.#access("readwrite");
    for (const [key, value] of Object.entries(tags)) {
      transaction.objectStore("tags").put({ key, value });
    }
    const counts = transaction.objectStore("counters");
    const totals = transaction.objectStore("histograms");
    const list = transaction.objectStore("events");
    await Promise.all([
      ...Object.entries(counters).map(async ([key, value]) => {
        const known: Entry<number> | undefined = await answer(counts.get(key));
        counts.put({ key, value: (known?.value ?? 0) + value });
      }),
      ...Object.entries(histograms).map(async ([key, value]) => {
        const known: (Totals & { key: string }) | undefined = await answer(
          totals.get(key)
        );
        totals.put({ key, ...combine(known, value) });
      }),
      (async () => {
        const free = Math.max(0, maximumEvents - (await answer(list.count())));
        for (const event of events.slice(0, free)) {
          list.add(event);
        }
      })(),
    ]);
  }

  /** Read everything and delete it. Tags stay. */
  async take(): Promise<Saved> {
    const transaction = await this.#access("readwrite");
    const [tags, counters, histograms, events]: [
      Entry<string>[],
      Entry<number>[],
      (Totals & { key: string })[],
      DiagnosticEvent[],
    ] = await Promise.all([
      answer(transaction.objectStore("tags").getAll()),
      answer(transaction.objectStore("counters").getAll()),
      answer(transaction.objectStore("histograms").getAll()),
      answer(transaction.objectStore("events").getAll()),
    ]);
    for (const area of ["counters", "histograms", "events"]) {
      transaction.objectStore(area).clear();
    }
    return {
      counters: record(counters),
      events,
      histograms: Object.fromEntries(
        histograms.map(({ key, ...totals }) => [key, totals])
      ),
      tags: record(tags),
    };
  }

  async delete() {
    const database = await this.#database;
    database?.close();
    indexedDB.deleteDatabase(this.#name);
  }
}
