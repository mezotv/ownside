import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

interface Table {
  index?: { name: string; unique: boolean }[];
  /** The name of the key. A key called "id" is counted up. */
  key: string;
}
interface Schema {
  name: string;
  tables: Record<string, Table>;
  version: number;
}

const events = { index: [{ name: "id", unique: true }], key: "id" };
/** The database that Insider's service worker also writes to. */
export const PUSH_DATABASE: Schema = {
  name: "INSIDER_WEB_PUSH_DB",
  tables: {
    notificationClick: events,
    notificationClose: events,
    notificationView: events,
    options: { index: [{ name: "key", unique: true }], key: "key" },
    settings: {
      index: [
        { name: "name", unique: true },
        { name: "value", unique: true },
      ],
      key: "id",
    },
  },
  version: 2,
};
export const HISTORY_DATABASE: Schema = {
  name: "INSIDER_CAMPAIGN_HISTORY_DB",
  tables: {
    campaignHistory: { index: [{ name: "t", unique: false }], key: "key" },
  },
  version: 1,
};

const answerOf = async <Result>(asked: IDBRequest<Result>) => {
  const answer = Promise.withResolvers<Result>();
  asked.addEventListener("success", () => answer.resolve(asked.result));
  asked.addEventListener("error", () =>
    answer.reject(asked.error ?? new Error("The database is not available."))
  );
  return await answer.promise;
};

/** Open one of Insider's databases. Gives nothing where they are blocked or after a denial. */
export const openDatabase = async (
  { name, tables, version }: Schema,
  signal: AbortSignal
) => {
  if (signal.aborted) {
    return;
  }
  let database: IDBDatabase;
  try {
    const opening = indexedDB.open(name, version);
    opening.addEventListener("upgradeneeded", () => {
      const created = opening.result;
      for (const [table, { index = [], key }] of Object.entries(tables)) {
        if (!created.objectStoreNames.contains(table)) {
          const records = created.createObjectStore(table, {
            autoIncrement: key === "id",
            keyPath: key,
          });
          for (const { name: field, unique } of index) {
            records.createIndex(field, field, { unique });
          }
        }
      }
    });
    database = await answerOf(opening);
  } catch {
    return;
  }
  if (signal.aborted) {
    database.close();
    return;
  }
  // Another tab may need to upgrade or delete the database.
  database.addEventListener("versionchange", () => database.close());
  const recordsOf = (table: string) =>
    database.transaction(table, "readwrite").objectStore(table);
  return {
    async all(table: string): Promise<Fields[]> {
      const found: Fields[] = await answerOf(recordsOf(table).getAll());
      return found.filter((record) => isFields(record));
    },
    close: () => database.close(),
    async put(table: string, record: Fields) {
      await answerOf(recordsOf(table).put(record));
    },
    async remove(table: string, key: string) {
      await answerOf(recordsOf(table).delete(key));
    },
  };
};
export type Database = NonNullable<Awaited<ReturnType<typeof openDatabase>>>;
