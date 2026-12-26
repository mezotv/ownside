import { listOf, fieldsOf, numberOf, textOf } from "@ownside/core/values";

import { joinBits } from "./click-bits.js";
import { readMember, writeMember } from "./click-storage.js";

/** Clicks that did not come with a parameter that the click cookies know. */
export type ListName = "gcl_aw" | "gcl_dc" | "gcl_gb";
export interface ListedClick {
  decoration: number;
  id: string;
  /** Milliseconds since the epoch. */
  time: number;
}
interface Entry extends ListedClick {
  expires: number;
}

const plainId = /^[\w-]+$/u;

const readEntries = (name: ListName, now: number): Entry[] =>
  listOf(readMember(name)).flatMap((item) => {
    const { expires, value } = fieldsOf(item);
    const {
      creationTimeMs,
      linkDecorationSources,
      value: id,
    } = fieldsOf(value);
    const text = textOf(id) ?? "";
    const end = numberOf(expires) ?? 0;
    return plainId.test(text) && end >= now
      ? {
          decoration: numberOf(linkDecorationSources) ?? 0,
          expires: end,
          id: text,
          time: numberOf(creationTimeMs) ?? 0,
        }
      : [];
  });

export const listedClicks = (name: ListName, now = Date.now()): ListedClick[] =>
  readEntries(name, now);

/** Add a click. The newest one from the same kind of place replaces the others. */
export const listClick = (
  name: ListName,
  { decoration, id }: Pick<ListedClick, "decoration" | "id">,
  expires: number,
  now = Date.now()
) => {
  const entries = readEntries(name, now);
  const added = { decoration, expires, id, time: now };
  const known = entries.find((entry) => entry.id === id);
  const similar = entries.findIndex((entry) => entry.decoration === decoration);
  if (known) {
    known.decoration = joinBits(known.decoration, decoration);
    known.time = Math.max(known.time, now);
  } else if (similar === -1) {
    entries.push(added);
  } else {
    entries[similar] = added;
  }
  writeMember(
    name,
    entries.map((entry) => ({
      expires: entry.expires,
      value: {
        creationTimeMs: entry.time,
        linkDecorationSources: entry.decoration,
        value: entry.id,
      },
    }))
  );
};
