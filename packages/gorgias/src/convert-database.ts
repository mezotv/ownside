import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The database that the original shares between campaigns and the cart. */
const name = "ConvertDB";
const version = 2;
const stores = { displays: "campaignDisplays", values: "storageKeys" };
const order = "campaign_id_display_timestamp";
const privatePrefix = "gorgias.privacy-session.";
const privateDisplays = `${privatePrefix}campaign-displays`;
const day = 24 * 60 * 60;
export const now = () => Math.floor(Date.now() / 1000);

export interface Display {
  id: string;
  time: number;
}

const settle = <Result>(request: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  request.addEventListener("success", () => resolve(request.result));
  request.addEventListener("error", () => reject(request.error));
  return promise;
};

const connect = () => {
  const request = indexedDB.open(name, version);
  request.addEventListener("upgradeneeded", () => {
    const { result } = request;
    if (!result.objectStoreNames.contains(stores.displays)) {
      result
        .createObjectStore(stores.displays, {
          autoIncrement: true,
          keyPath: "id",
        })
        .createIndex(order, ["campaign_id", "display_timestamp"]);
    }
    if (!result.objectStoreNames.contains(stores.values)) {
      result.createObjectStore(stores.values, { keyPath: "key" });
    }
  });
  return settle(request);
};
/** Use one store, and close the connection whatever happens. */
const withStore = async <Result>(
  signal: AbortSignal,
  store: string,
  mode: IDBTransactionMode,
  task: (place: IDBObjectStore) => IDBRequest<Result>
): Promise<Result | undefined> => {
  if (signal.aborted) {
    return undefined;
  }
  try {
    const database = await connect();
    try {
      // The visitor may have withdrawn while the database opened.
      return signal.aborted
        ? undefined
        : await settle(
            task(database.transaction(store, mode).objectStore(store))
          );
    } finally {
      database.close();
    }
  } catch {
    return undefined;
  }
};

/** Open the database only when it exists already. */
const connectExisting = () => {
  const request = indexedDB.open(name);
  request.addEventListener("upgradeneeded", () => {
    request.transaction?.abort();
  });
  return settle(request);
};
/** Empty the database. Deleting it would block pages that still have it open. */
export const forgetDatabase = async () => {
  try {
    const database = await connectExisting();
    try {
      const known = Object.values(stores).filter((store) =>
        database.objectStoreNames.contains(store)
      );
      if (known.length > 0) {
        const change = database.transaction(known, "readwrite");
        await Promise.all(
          known.map((store) => settle(change.objectStore(store).clear()))
        );
      }
    } finally {
      database.close();
    }
  } catch {
    // There is no such database, or the browser blocks it.
  }
};

const readDisplays = (source: Value): Display[] =>
  listOf(source)
    .map(fieldsOf)
    .map((item) => ({
      id: textOf(item.campaign_id) ?? "",
      time: numberOf(item.display_timestamp) ?? 0,
    }));

const sessionDisplays = () =>
  readDisplays(
    parseValue(readStorage("sessionStorage", privateDisplays))
  ).filter(({ time }) => time >= now() - day);

/** Campaign displays and the last cart. A declined choice keeps them in the session. */
export const createConvertDatabase = (
  signal: AbortSignal,
  isPrivate: () => boolean
) => ({
  async addDisplay(id: string) {
    if (signal.aborted) {
      return;
    }
    const display = { campaign_id: id, display_timestamp: now() };
    if (!isPrivate()) {
      await withStore(signal, stores.displays, "readwrite", (place) =>
        place.add(display)
      );
      return;
    }
    writeStorage(
      "sessionStorage",
      privateDisplays,
      JSON.stringify([
        ...sessionDisplays().map((item) => ({
          campaign_id: item.id,
          display_timestamp: item.time,
        })),
        display,
      ])
    );
  },
  async displays(): Promise<Display[]> {
    if (isPrivate()) {
      return sessionDisplays();
    }
    const stored = await withStore(
      signal,
      stores.displays,
      "readonly",
      (place) =>
        // SAFETY: The members of each record are checked while they are read.
        place.getAll() as IDBRequest<Value>
    );
    return [...readDisplays(stored), ...sessionDisplays()];
  },
  async read(key: string): Promise<Value> {
    if (isPrivate()) {
      return parseValue(
        readStorage("sessionStorage", `${privatePrefix}convert-key.${key}`)
      );
    }
    const record = await withStore(
      signal,
      stores.values,
      "readonly",
      (place) =>
        // SAFETY: Only the value is taken, and callers check it.
        place.get(key) as IDBRequest<Value>
    );
    return fieldsOf(record).value;
  },
  async write(key: string, value: Fields) {
    if (signal.aborted) {
      return;
    }
    if (isPrivate()) {
      writeStorage(
        "sessionStorage",
        `${privatePrefix}convert-key.${key}`,
        JSON.stringify(value)
      );
      return;
    }
    await withStore(signal, stores.values, "readwrite", (place) =>
      place.put({ key, value })
    );
  },
});
export type ConvertDatabase = ReturnType<typeof createConvertDatabase>;
