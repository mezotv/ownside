import { readStorage, writeStorage } from "@ownside/core/storage";
import { isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

export type Subject = "groupId" | "userId";

const storageKey = "__va_attribution";
const traitsKey = { groupId: "groupTraits", userId: "traits" } as const;

const readSubject = (stored: Fields, subject: Subject): Fields => {
  const id = textOf(stored[subject]);
  if (id === undefined) {
    return {};
  }
  const key = traitsKey[subject];
  const traits = stored[key];
  return { [subject]: id, ...(isFields(traits) && { [key]: traits }) };
};

const sameTraits = (left: Fields, right: Fields) => {
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length &&
    names.every((name) => name in right && left[name] === right[name])
  );
};

/** Remember the user and group that later events belong to. */
export const attributionStore = () => {
  // Holds the state only when the browser refuses storage.
  let fallback: Fields | undefined;

  const read = (): Fields => {
    if (fallback) {
      return fallback;
    }
    const stored = parseFields(readStorage("localStorage", storageKey)) ?? {};
    return {
      ...readSubject(stored, "userId"),
      ...readSubject(stored, "groupId"),
    };
  };
  const write = (state: Fields) => {
    const text = state.userId || state.groupId ? JSON.stringify(state) : null;
    fallback = writeStorage("localStorage", storageKey, text)
      ? undefined
      : state;
  };

  return {
    clear: () => write({}),
    /** The part of a payload that says who caused the event. */
    describe(): Fields {
      const { groupId, groupTraits, traits, userId } = read();
      const props: Fields = isFields(traits) ? { ...traits } : {};
      if (isFields(groupTraits)) {
        for (const [name, value] of Object.entries(groupTraits)) {
          props[`group_${name}`] = value;
        }
      }
      return {
        ...(userId && { userId }),
        ...(groupId && { groupId }),
        ...(Object.keys(props).length && { props }),
      };
    },
    /** Add traits to the current ID, or start over with another. Returns false if nothing changed. */
    set(subject: Subject, id: string, traits: Fields) {
      const key = traitsKey[subject];
      const { [key]: stored, ...others } = read();
      const known = isFields(stored) ? stored : {};
      const unchangedId = others[subject] === id;
      const next = unchangedId ? { ...known, ...traits } : traits;
      if (unchangedId && sameTraits(known, next)) {
        return false;
      }
      write({
        ...others,
        [subject]: id,
        ...(Object.keys(next).length && { [key]: next }),
      });
      return true;
    },
  };
};
