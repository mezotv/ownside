import { randomId } from "@ownside/core/crypto";
import { compact, fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { digestMetadata } from "./digests.js";
import { partnerVisitor } from "./partner-ids.js";
import { year } from "./store.js";
import type { Store } from "./store.js";

export const ownSource = "snitcher.sdk";

/** The browser's ID and the traits the page has given it. */
export const visitorKeeper = (store: Store, withPartners: boolean) => {
  const traits = (): Fields => fieldsOf(store.read("user_traits"));
  const save = (next: Fields) => {
    store.write("user_traits", next, { expires: year });
  };
  // Earlier releases also saved identities from other sources. The script deletes those.
  const saved = traits();
  if (saved.$source && saved.$source !== ownSource) {
    save(
      Object.fromEntries(
        Object.entries(saved).filter(
          ([name]) =>
            name !== "email" &&
            name !== "$source" &&
            !name.startsWith("sn_ext_")
        )
      )
    );
  }
  const deviceId = () => {
    const known = store.read("device_id");
    if (known) {
      return String(known);
    }
    const created = randomId();
    store.write("device_id", created, { cookie: true, expires: year });
    return created;
  };
  return {
    addTraits(added: Fields) {
      const simple = Object.entries(added).filter(
        ([, value]) =>
          value !== null &&
          value !== undefined &&
          !isFields(value) &&
          !Array.isArray(value)
      );
      save({ ...traits(), ...Object.fromEntries(simple) });
    },
    deviceId,
    forget() {
      store.remove("device_id");
      store.remove("user_traits");
    },
    get(): Fields {
      const current = traits();
      return compact({
        deviceId: deviceId(),
        email: textOf(current.email),
        snmeta: digestMetadata(),
        traits: current,
        ...(withPartners && partnerVisitor()),
      });
    },
  };
};
export type VisitorKeeper = ReturnType<typeof visitorKeeper>;
