import { randomId } from "@ownside/core/crypto";

import type { ConsentKeeper } from "./consent.js";
import { forget, readSaved, readTab, save, writeTab } from "./store.js";

const name = "aid";
/** Default marks IDs that were not derived from the device with this prefix. */
const createId = () => `fb_${randomId()}`;

const known = () => readTab(name) ?? readSaved(name) ?? undefined;

/** Keep one ID per browser. Without analytics consent, it lasts for the page. */
export const visitorKeeper = (
  consent: ConsentKeeper,
  provide: (() => Promise<string>) | undefined
) => {
  let current: string | undefined;
  let generation = 0;

  const keep = (id: string) => {
    current = id;
    if (consent.state.analytics) {
      save(name, id);
    }
    return id;
  };
  return {
    /** Forget the copy in memory, because another tab has replaced it. */
    drop() {
      generation += 1;
      current = undefined;
      writeTab(name, null);
    },
    forget() {
      generation += 1;
      current = undefined;
      forget(name);
    },
    get id() {
      const isAllowed = consent.state.analytics;
      current ??= (isAllowed ? known() : undefined) ?? keep(createId());
      return current;
    },
    async load() {
      const isAllowed = consent.state.analytics;
      const saved = isAllowed ? known() : undefined;
      if (current || saved || !provide || !isAllowed) {
        current ??= saved ?? keep(createId());
        return;
      }
      const started = generation;
      let id = createId();
      try {
        id = (await provide()) || id;
      } catch {
        // The random ID serves as well.
      }
      if (started === generation && !current) {
        keep(id);
      }
    },
  };
};
export type VisitorKeeper = ReturnType<typeof visitorKeeper>;
