import { quietly } from "@ownside/core/async";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isNumber,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const prefix = "WI_FREQUENCY_";
const area = "localStorage";
const minute = 60_000;
const day = 1440 * minute;
const units = new Map<Value, number>([
  ["DAYS", day],
  ["MINUTES", minute],
  ["MONTHS", 28 * day],
  ["WEEKS", 7 * day],
]);
const usualRest = { backoffTimeDuration: 2, backoffTimeUnit: "WEEKS" };

const settle = <Result>(request: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  request.addEventListener("success", () => resolve(request.result), {
    once: true,
  });
  request.addEventListener("error", () => reject(new Error("No database")), {
    once: true,
  });
  return promise;
};
const openDatabase = () => {
  const opening = indexedDB.open("hs-cta-interactions", 1);
  opening.addEventListener("upgradeneeded", () =>
    opening.result.createObjectStore("cta", { keyPath: "id" })
  );
  return settle(opening);
};
const inDatabase = async <Result>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<Result>
) => {
  const database = await openDatabase();
  try {
    return await settle(
      use(database.transaction("cta", mode).objectStore("cta"))
    );
  } finally {
    database.close();
  }
};

const restOf = ({ backoffTimeDuration, backoffTimeUnit }: Fields) =>
  Number(backoffTimeDuration) * (units.get(backoffTimeUnit) ?? Number.NaN);
/** The call to action may appear again after its rest. */
const isOver = (saved: Fields) =>
  saved.frequency === "REPEAT_FOREVER" ||
  (saved.frequency === "REPEAT_ONCE" &&
    Date.now() > Number(saved.timeSaved) + restOf(saved));
const ruleOf = (config: Fields) => {
  const { backoff, frequency } = isFields(config.displayFrequency)
    ? config.displayFrequency
    : { backoff: usualRest, frequency: "REPEAT_ONCE" };
  return { frequency, rest: isFields(backoff) ? backoff : usualRest };
};

/** Remember which calls to action a visitor closed or followed. */
export const loadFrequencies = async (signal: AbortSignal) => {
  const rows = await quietly(
    inDatabase<Value[]>("readonly", (store) => store.getAll())
  );
  const saved = listOf(rows).map((row) => fieldsOf(row));
  const canStore =
    !signal.aborted &&
    writeStorage(area, "hs-cta-test", "test") &&
    writeStorage(area, "hs-cta-test", null);

  const closedAt = (id: number) => {
    const entry = parseFields(readStorage(area, `${prefix}${id}`));
    if (entry) {
      const time = Number(entry.timeSaved);
      if (!Number.isNaN(time)) {
        return time;
      }
      return entry.frequency === "ONCE_OFF" ? Date.now() : undefined;
    }
    if (canStore) {
      return;
    }
    const row = saved.find((candidate) => candidate.id === id);
    const { timeSaved } = fieldsOf(row?.savedFrequencyRules);
    return isNumber(timeSaved) ? timeSaved : undefined;
  };
  const clean = () => {
    for (const { id, savedFrequencyRules } of saved) {
      if (isNumber(id) && isOver(fieldsOf(savedFrequencyRules))) {
        void quietly(
          inDatabase<undefined>("readwrite", (store) => store.delete(id))
        );
      }
    }
    const names = Object.keys(globalThis[area]);
    for (const name of names) {
      const entry = name.startsWith(prefix)
        ? parseFields(readStorage(area, name))
        : undefined;
      if (entry && isOver(entry)) {
        writeStorage(area, name, null);
      }
    }
  };
  return {
    /** The visitor has seen enough of a call to action for now. */
    isResting(config: Fields, id: number) {
      const { frequency, rest } = ruleOf(config);
      const time = frequency === "REPEAT_FOREVER" ? undefined : closedAt(id);
      return (
        time !== undefined &&
        (frequency === "ONCE_OFF" ||
          (frequency === "REPEAT_ONCE" && time > Date.now() - restOf(rest)))
      );
    },
    rest(config: Fields, id: number) {
      const { frequency, rest } = ruleOf(config);
      const { backoffTimeDuration, backoffTimeUnit } = rest;
      const entry = {
        backoffTimeDuration,
        backoffTimeUnit,
        frequency,
        timeSaved: Date.now(),
      };
      if (
        frequency !== "REPEAT_FOREVER" &&
        writeStorage(area, `${prefix}${id}`, JSON.stringify(entry))
      ) {
        void quietly(
          inDatabase("readwrite", (store) =>
            store.put({ id, savedFrequencyRules: entry })
          )
        );
      }
      if (canStore) {
        clean();
      }
    },
  };
};
export type Frequencies = Awaited<ReturnType<typeof loadFrequencies>>;
