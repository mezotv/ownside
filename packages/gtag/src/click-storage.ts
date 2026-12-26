import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

// Google scripts share this record, so members that are not ours stay as they are.
const key = "_gcl_ls";
const header = { schema: "gcl", version: 1 };

const readRecord = (): Fields | undefined => {
  const stored = readStorage("localStorage", key);
  if (stored === null) {
    return { ...header };
  }
  const record = parseFields(stored);
  return record?.schema === header.schema && record.version === header.version
    ? record
    : undefined;
};

const expired = 9;
/** Empty the members that have expired, on every level. */
const withoutExpired = (value: Value, now: number): Value => {
  if (Array.isArray(value)) {
    return listOf(value).map((item) => withoutExpired(item, now));
  }
  const record = fieldsOf(value);
  if ("expires" in record && "value" in record) {
    return Number(record.expires) >= now
      ? value
      : { ...record, error: expired, value: null };
  }
  return isPresent(value) && Object.keys(record).length > 0
    ? Object.fromEntries(
        Object.entries(record).map(([name, item]) => [
          name,
          withoutExpired(item, now),
        ])
      )
    : value;
};

export const readMember = (name: string): Value => readRecord()?.[name];
export const writeMember = (name: string, value: Value, now = Date.now()) => {
  const record = readRecord();
  if (record) {
    writeStorage(
      "localStorage",
      key,
      JSON.stringify(withoutExpired({ ...record, [name]: value }, now))
    );
  }
};

/** Members that expire as a whole. */
const readExpiring = (name: string, now = Date.now()) => {
  const member = fieldsOf(readMember(name));
  return Number(member.expires) >= now ? fieldsOf(member.value) : undefined;
};
const writeExpiring = (name: string, value: Fields, expires: number) =>
  writeMember(name, { expires, value });

export interface StoredClick {
  decoration: number;
  id: string;
  /** Milliseconds since the epoch. */
  time: number;
}

export const readStoredClick = (): StoredClick | undefined => {
  const stored = readExpiring("gclid");
  const id = textOf(stored?.value);
  return id
    ? {
        decoration: numberOf(stored?.linkDecorationSources) ?? 0,
        id,
        time: numberOf(stored?.creationTimeMs) ?? 0,
      }
    : undefined;
};

export const writeStoredClick = (
  { decoration, id }: Pick<StoredClick, "decoration" | "id">,
  expires: number,
  now = Date.now()
) =>
  writeExpiring(
    "gclid",
    { creationTimeMs: now, linkDecorationSources: decoration, value: id },
    expires
  );

const counterNames = ["value", "timeouts", "errors", "eopCount"];

const counterOf = (counts: readonly number[], now: number) => ({
  ...Object.fromEntries(
    counterNames.map((name, index) => [name, counts[index] ?? 0])
  ),
  creationTimeMs: now,
});

/** Start to count conversions. A new browser cookie starts again. */
export const prepareCounter = (
  expires: number,
  {
    now = Date.now(),
    restart = false,
  }: { now?: number; restart?: boolean } = {}
) => {
  if (restart || numberOf(readExpiring("gcl_ctr")?.value) === undefined) {
    writeExpiring("gcl_ctr", counterOf([], now), expires);
  }
};

/** Count conversions of this browser. The result has the form that hits report. */
export const countConversion = (expires: number, now = Date.now()) => {
  const stored = readExpiring("gcl_ctr") ?? {};
  const counts = counterNames.map((name, index) => {
    const count = numberOf(stored[name]) ?? 0;
    return index === 0 ? count + 1 : count;
  });
  writeExpiring("gcl_ctr", counterOf(counts, now), expires);
  return counts.join("~");
};

const joinLifetime = 300_000;
const joinPause = 60_000;
/** Whether this browser has to report to the display network again. */
export const claimJoin = (now = Date.now()) => {
  const stored = readExpiring("gsid_dc");
  const last = numberOf(stored?.lastJoinedTimeMs) ?? 0;
  const known = last >= now - joinLifetime ? textOf(stored?.joinId) : undefined;
  if (known && last >= now - joinPause) {
    return false;
  }
  writeExpiring(
    "gsid_dc",
    { joinId: known ?? crypto.randomUUID(), lastJoinedTimeMs: now },
    now + joinLifetime
  );
  return true;
};
