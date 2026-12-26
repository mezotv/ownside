import type { Fields } from "@ownside/core/values";

interface StoreOptions {
  database: string;
  store: string;
  /** Every store of the database. All are created together. */
  stores: readonly string[];
  /** Do not create a missing database. Defaults to true. */
  create?: boolean;
}

const answer = <Result>(operation: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  operation.addEventListener("success", () => resolve(operation.result));
  operation.addEventListener("error", () => reject(operation.error));
  return promise;
};
const finished = (transaction: IDBTransaction) => {
  const { promise, reject, resolve } = Promise.withResolvers<null>();
  transaction.addEventListener("complete", () => resolve(null));
  transaction.addEventListener("abort", () => reject(transaction.error));
  transaction.addEventListener("error", () => reject(transaction.error));
  return promise;
};

/** One IndexedDB store with JSON records under text keys. */
export const createStore = <Entry extends object = Fields>({
  create = true,
  database,
  store,
  stores,
}: StoreOptions) => {
  let connection: Promise<IDBDatabase> | undefined;
  const open = async () => {
    if (!create) {
      const known = await indexedDB.databases();
      if (!known.some(({ name }) => name === database)) {
        throw new Error(`${database} does not exist`);
      }
    }
    const request = indexedDB.open(database, 1);
    request.addEventListener("upgradeneeded", () => {
      for (const name of stores) {
        if (!request.result.objectStoreNames.contains(name)) {
          request.result.createObjectStore(name);
        }
      }
    });
    return answer(request);
  };
  const connect = () => {
    connection ??= open();
    return connection;
  };
  const access = async (mode: IDBTransactionMode) => {
    const opened = await connect();
    try {
      return opened.transaction(store, mode);
    } catch (error) {
      if (error instanceof DOMException && error.name === "InvalidStateError") {
        connection = undefined;
        const renewed = await connect();
        return renewed.transaction(store, mode);
      }
      throw error;
    }
  };
  const write = async (change: (target: IDBObjectStore) => void) => {
    const transaction = await access("readwrite");
    change(transaction.objectStore(store));
    await finished(transaction);
  };
  return {
    async all(): Promise<Entry[]> {
      const transaction = await access("readonly");
      return answer(transaction.objectStore(store).getAll());
    },
    async close() {
      const opened = await connection;
      opened?.close();
      connection = undefined;
    },
    async get(key: string): Promise<Entry | undefined> {
      const transaction = await access("readonly");
      return answer(transaction.objectStore(store).get(key));
    },
    remove: (key: string) => write((target) => target.delete(key)),
    /** Remove every entry that matches, in one transaction. */
    async removeWhere(matches: (key: string, entry: Entry) => boolean) {
      const transaction = await access("readwrite");
      const target = transaction.objectStore(store);
      const [keys, entries]: [IDBValidKey[], Entry[]] = await Promise.all([
        answer(target.getAllKeys()),
        answer(target.getAll()),
      ]);
      for (const [index, entry] of entries.entries()) {
        const key = keys[index];
        if (key !== undefined && matches(String(key), entry)) {
          target.delete(key);
        }
      }
      await finished(transaction);
    },
    set: (key: string, value: Entry) =>
      write((target) => target.put(value, key)),
    /** Change an entry within one transaction, so that another tab cannot interfere. */
    async update(key: string, change: (value?: Entry) => Entry) {
      const transaction = await access("readwrite");
      const target = transaction.objectStore(store);
      const current: Entry | undefined = await answer(target.get(key));
      target.put(change(current), key);
      await finished(transaction);
    },
  };
};
export type Store<Entry extends object> = ReturnType<typeof createStore<Entry>>;
