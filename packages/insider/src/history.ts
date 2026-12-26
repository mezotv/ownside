import { pause, quietly } from "@ownside/core/async";
import { isNumber, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Interaction } from "./campaigns.js";
import { nowSeconds } from "./clock.js";
import { HISTORY_DATABASE, openDatabase } from "./database.js";
import type { Database } from "./database.js";
import type { Flow } from "./flow.js";
import type { Reporter } from "./reporter.js";

const table = "campaignHistory";
const prefix = "ins-interaction-history-";
const mostRecords = 100;
const longestWait = 500;
/** The field that counts each interaction. The names are Insider's own. */
const fields = { closed: "c", joined: "j", "step1-displayed": "s" } as const;

interface HistoryRecord extends Fields {
  /** The campaign's builder. */
  b: number | string | null;
  c: number;
  j: number;
  s: number;
  /** When the visitor first met the campaign, in seconds. */
  t: number;
}
type Counts = Pick<HistoryRecord, "c" | "j" | "s">;

const none = (): Counts => ({ c: 0, j: 0, s: 0 });
const countOf = (record: Fields, name: keyof Counts) => {
  const value = record[name];
  return isNumber(value) ? value : 0;
};

/** Count how often the visitor saw, clicked and closed each campaign. */
export const createHistory = (
  signal: AbortSignal,
  flow: Flow,
  report: Reporter["report"]
) => {
  const records = new Map<string, HistoryRecord>();
  const pending = new Map<string, Counts>();
  let database: Database | undefined;
  let loading: Promise<void> | undefined;
  let isLoaded = false;

  const save = (key: string) => {
    const record = records.get(key);
    if (database && record && !flow.essentialOnly) {
      void quietly(database.put(table, { key, ...record }));
    }
  };
  const evict = () => {
    const [oldest] = [...records].toSorted(
      ([, left], [, right]) => left.t - right.t
    );
    if (oldest) {
      const [key] = oldest;
      records.delete(key);
      pending.delete(key);
      if (database) {
        void quietly(database.remove(table, key));
      }
    }
  };
  /** Add what happened before the stored records arrived. */
  const merge = (row: Fields) => {
    const { b: builder, key, t: time } = row;
    if (!isText(key)) {
      return;
    }
    const recent = pending.get(key) ?? none();
    const known = records.get(key);
    records.set(key, {
      b:
        isText(builder) || isNumber(builder)
          ? builder || (known?.b ?? null)
          : (known?.b ?? null),
      c: countOf(row, "c") + recent.c,
      j: countOf(row, "j") + recent.j,
      s: countOf(row, "s") + recent.s,
      t: isNumber(time) ? time : (known?.t ?? nowSeconds()),
    });
  };
  const read = async () => {
    database = await openDatabase(HISTORY_DATABASE, signal);
    const opened = database;
    signal.addEventListener("abort", () => opened?.close(), { once: true });
    if (opened) {
      const rows = await quietly(opened.all(table), (error) => report(error));
      for (const row of rows ?? []) {
        merge(row);
      }
      for (const key of pending.keys()) {
        save(key);
      }
    }
    pending.clear();
    isLoaded = true;
  };
  return {
    add(id: string, interaction: Interaction, builder?: number) {
      const key = prefix + id;
      if (!records.has(key)) {
        if (records.size >= mostRecords) {
          evict();
        }
        records.set(key, { b: null, ...none(), t: nowSeconds() });
      }
      const record = records.get(key);
      if (!record) {
        return;
      }
      const field = fields[interaction];
      record.b ||= builder ?? null;
      record[field] += 1;
      if (!isLoaded) {
        const recent = pending.get(key) ?? none();
        recent[field] += 1;
        pending.set(key, recent);
      }
      save(key);
    },
    all: (): Record<string, HistoryRecord> => Object.fromEntries(records),
    /** Read the stored records. Campaigns wait half a second at most. */
    async load() {
      if (!isLoaded && !flow.essentialOnly) {
        loading ??= read();
        await Promise.race([loading, pause(signal, longestWait)]);
      }
    },
    sum: (ids: string[], interaction: Interaction) =>
      ids.reduce(
        (total, id) =>
          total + (records.get(prefix + id)?.[fields[interaction]] ?? 0),
        0
      ),
    sumByBuilder: (builder: number | string, interaction: Interaction) =>
      [...records.values()]
        .filter(({ b: known }) => known && String(known) === String(builder))
        .reduce((total, record) => total + record[fields[interaction]], 0),
  };
};
export type History = ReturnType<typeof createHistory>;
