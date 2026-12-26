import { parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** How long a variable lasts: for this page, this tab, or until it is removed. */
export type VariableScope = "page" | "persist" | "session";

const prefix = "_zaraz_";
const consentPrefix = `${prefix}google_consent_`;

const areas = ["localStorage", "sessionStorage"] as const;
const openStorage = (name: (typeof areas)[number]): Storage | undefined => {
  try {
    return window[name];
  } catch {
    // The browser blocks storage on this page.
  }
};
const entriesOf = (storage: Storage | undefined, start: string) =>
  Object.keys(storage ?? {})
    .filter((key) => key.startsWith(start))
    .map((key) => ({ key, text: storage?.getItem(key) }));

/** Hold the variables that Zaraz sends with every event. */
export const variableStore = () => {
  const [local, session] = areas.map((name) => openStorage(name));
  let page = new Map<string, string>();
  const stored = (label: string): Fields => {
    const found: Fields = {};
    for (const storage of [local, session]) {
      for (const { key, text } of entriesOf(storage, prefix)) {
        const value = parseValue(text);
        found[label + key.slice(prefix.length)] =
          value === undefined ? text : value;
      }
    }
    return found;
  };
  return {
    /** Every variable. Page variables win over stored ones. */
    all: (): Fields => ({
      ...stored(""),
      ...Object.fromEntries(
        [...page].map(([key, text]) => [key, parseValue(text)])
      ),
    }),
    clearPage() {
      page = new Map();
    },
    /** Browser events carry only the Google consent state, as stored. */
    consentState: (): Fields =>
      Object.fromEntries(
        entriesOf(local, consentPrefix).map(({ key, text }) => [key, text])
      ),
    forget() {
      page = new Map();
      for (const storage of [local, session]) {
        for (const { key } of entriesOf(storage, prefix)) {
          storage?.removeItem(key);
        }
      }
    },
    /** Replace a variable in every scope. Without a value it is removed. */
    set(name: string, value: Value, scope: VariableScope = "persist") {
      const text: string | undefined = JSON.stringify(value);
      const key = prefix + name;
      local?.removeItem(key);
      session?.removeItem(key);
      page.delete(name);
      if (text === undefined) {
        return;
      }
      if (scope === "page") {
        page.set(name, text);
      } else {
        try {
          (scope === "session" ? session : local)?.setItem(key, text);
        } catch {
          // The storage is full.
        }
      }
    },
    stored,
  };
};
