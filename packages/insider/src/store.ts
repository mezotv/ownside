import { isFields, isText, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { inDays, inFuture, MINUTE } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import { isCampaignName, isEssential, NAMES, shortName } from "./names.js";
import { isStorable } from "./personal.js";
import type { Worker } from "./worker.js";

type Area = "localStorage" | "sessionStorage";
export interface StoredEntry {
  expires?: number;
  name: string;
  value: Value;
}
interface SetOptions {
  /** Insider's own data may hold long numbers that resemble card numbers. */
  allowNumbers?: boolean;
  /** Milliseconds since 1970. One day from now if left out. */
  expires?: number | undefined;
}

const areaOf = (area: Area) => {
  try {
    return globalThis[area];
  } catch {
    // Reading the property throws where storage is blocked.
  }
};
const unwrap = (text: string | null) => {
  const parsed = parseValue(text);
  return isFields(parsed) && parsed.data !== undefined && "_expires" in parsed
    ? parsed
    : undefined;
};
const startedAt = (session: Value) => {
  const id = isFields(session) ? session.id : undefined;
  return isText(id) ? Number(id.split("_").at(-1)) || 0 : 0;
};

/** Read a value that Insider or the page stored. */
export const read = (name: string): Value => {
  const text = areaOf("localStorage")?.getItem(name) ?? null;
  const stored = unwrap(text);
  const value = stored ? stored.data : text;
  if (isText(value) && /\{".*:+.*\}/u.test(value)) {
    return parseValue(value) ?? null;
  }
  return value === "" && !stored ? null : value;
};

const entries = (): StoredEntry[] => {
  const area = areaOf("localStorage");
  return Array.from({ length: area?.length ?? 0 }, (_, index) => {
    const name = area?.key(index) ?? "";
    const text = area?.getItem(name) ?? null;
    const stored = unwrap(text);
    return stored
      ? { expires: Number(stored._expires), name, value: stored.data }
      : { name, value: text };
  });
};

/** Insider wraps each value with its expiry time and refuses personal data. */
export const createStore = (options: {
  essentialOnly: () => boolean;
  refused: (name: string) => void;
  worker: Worker;
}) => {
  const { worker } = options;
  const write = (name: string, value: Value, settings: SetOptions = {}) => {
    if (value === undefined) {
      debug(
        "Invalid storage data: %s.",
        LEVEL.warning,
        JSON.stringify({ name })
      );
      return;
    }
    if (options.essentialOnly() && !isEssential(name)) {
      debug(
        'Storage name "%s" is not eligible to be set in Light API.',
        LEVEL.info,
        shortName(name)
      );
      return;
    }
    if (!isStorable(name, value, settings.allowNumbers)) {
      options.refused(name);
      return;
    }
    // Without wider consent, a campaign is only remembered for the visit.
    const expires =
      options.essentialOnly() && isCampaignName(name)
        ? inFuture(30 * MINUTE)
        : (settings.expires ?? inDays(1));
    const content = JSON.stringify(
      Object.fromEntries([
        ["data", value],
        ["_expires", expires],
      ])
    );
    try {
      areaOf("localStorage")?.setItem(name, content);
    } catch {
      return;
    }
    worker.mirror({ content, name }, "write");
  };
  const remove = (name: string) => {
    areaOf("localStorage")?.removeItem(name);
    worker.mirror({ name }, "delete");
  };
  const adopt = ({ key, value }: Fields) => {
    const stored = isText(value) ? unwrap(value) : undefined;
    if (!isText(key) || !stored) {
      return;
    }
    // The newest session wins, whichever site started it.
    if (
      key === NAMES.session &&
      startedAt(stored.data) <= startedAt(read(NAMES.session))
    ) {
      return;
    }
    write(key, stored.data, {
      allowNumbers: true,
      expires: new Date(Number(stored._expires)).getTime(),
    });
  };
  const store = {
    /** Forget everything that Insider stored, for example when consent changes. */
    clear() {
      for (const { expires, name } of entries()) {
        if (expires) {
          remove(name);
        }
      }
    },
    entries,
    expiry: (name: string) =>
      Number(unwrap(areaOf("localStorage")?.getItem(name) ?? null)?._expires),
    get: read,
    /** Copy what other sites of the company know, then drop what has expired. */
    migrate(finished: () => void) {
      worker.read((shared) => {
        for (const entry of shared) {
          adopt(entry);
        }
        for (const { expires, name } of entries()) {
          if (expires !== undefined && Date.now() > expires) {
            remove(name);
          }
        }
        debug("Worker version synchronized. API re-initialized.");
        finished();
      });
    },
    remove,
    session: {
      get(name: string): Value {
        const text = areaOf("sessionStorage")?.getItem(name) ?? null;
        return parseValue(text) ?? text;
      },
      remove(name: string) {
        areaOf("sessionStorage")?.removeItem(name);
      },
      set(name: string, value: Value) {
        if (!isStorable(name, value)) {
          options.refused(name);
          return;
        }
        try {
          areaOf("sessionStorage")?.setItem(
            name,
            isText(value) ? value : JSON.stringify(value)
          );
        } catch {
          // Storage can be full or blocked.
        }
      },
    },
    set: write,
    supported() {
      try {
        const area = areaOf("localStorage");
        area?.setItem(NAMES.support, "1");
        const works = area?.getItem(NAMES.support) === "1";
        area?.removeItem(NAMES.support);
        return works;
      } catch {
        return false;
      }
    },
    update(name: string, changes: Fields, expires?: number) {
      const current = read(name);
      write(
        name,
        { ...(isFields(current) && current), ...changes },
        { expires }
      );
    },
  };
  return store;
};
export type Store = ReturnType<typeof createStore>;
