import { fieldsOf, isText, textOf } from "@ownside/core/values";

import { pageReferrer } from "./addresses.js";
import { inFuture, MINUTE, nowSeconds } from "./clock.js";
import { NAMES } from "./names.js";
import type { Store } from "./store.js";
import { randomText } from "./text.js";

const createId = () =>
  `${[8, 4, 4, 4, 12].map((length) => randomText(length)).join("-")}_${nowSeconds()}`;

/** A visit lasts until half an hour has passed without a page view. */
export const createSession = (store: Store) => {
  let fresh = false;
  const stored = () => textOf(fieldsOf(store.get(NAMES.session)).id);
  const expired = () => !(Date.now() <= store.expiry(NAMES.session));
  const save = (id: string) =>
    store.set(NAMES.session, { id }, { expires: inFuture(30 * MINUTE) });
  return {
    /** The current ID. A visit that has ended starts again. */
    get id() {
      if (stored() !== undefined && expired()) {
        save(createId());
        fresh = true;
      }
      return stored() ?? null;
    },
    /** Whether this page started the visit. */
    get isNew() {
      return fresh;
    },
    rememberSource() {
      const referrer = pageReferrer();
      if (referrer && !referrer.includes(location.host)) {
        store.session.set(NAMES.sessionSource, referrer);
      }
    },
    get source() {
      const source = store.session.get(NAMES.sessionSource);
      return isText(source) ? source : "";
    },
    start() {
      const id = stored();
      if (id === undefined || expired()) {
        save(createId());
        fresh = true;
      } else {
        save(id);
      }
    },
  };
};
export type Session = ReturnType<typeof createSession>;
