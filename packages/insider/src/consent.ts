import { fieldsOf } from "@ownside/core/values";

import { inDays } from "./clock.js";
import { debug } from "./debug.js";
import type { ConsentFlow, Flow } from "./flow.js";
import { NAMES } from "./names.js";
import type { Store } from "./store.js";

/** Remember what the visitor agreed to, and whether that changed. */
export const createConsent = (flow: Flow, store: Store) => {
  const stored = () => fieldsOf(store.get(NAMES.consent));
  return {
    /** With analytics consent only, a change of mind deletes what was stored. */
    get clearsOnChange() {
      return flow.analyticsOnly;
    },
    get hasChanged() {
      return Boolean(stored().changed);
    },
    markChanged(isChanged: boolean) {
      if (isChanged) {
        store.update(NAMES.consent, { changed: true }, inDays(365));
      }
    },
    save(): ConsentFlow | -1 {
      const { current } = flow;
      if (flow.analyticsOnly && stored().flow !== current) {
        debug("Consent has changed, clearing the storage.");
        store.clear();
      }
      if (!current) {
        return -1;
      }
      store.set(NAMES.consent, { flow: current }, { expires: inDays(365) });
      return current;
    },
  };
};
