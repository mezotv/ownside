import type { Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import { readLinkIdentity } from "../visit.js";
import { readMarket, setPageMarket } from "./market.js";
import type { TokenProvider } from "./personalizer.js";
import { Personalizer } from "./personalizer.js";
import type { Person } from "./records.js";

const describePerson = ({ identity, owner }: Tracker): Person | undefined => {
  const { $anonymous, $email, $id, $phone_number } = identity.fields ?? {};
  const link = readLinkIdentity(owner);
  const person = {
    _kx: identity.exchangeId ?? textOf(link?._kx),
    anonymous_id: textOf($anonymous),
    email: textOf($email) ?? textOf(link?.$email),
    external_id: textOf($id),
    phone_number: textOf($phone_number),
  };
  return person.email || person.phone_number || person.external_id || person._kx
    ? person
    : undefined;
};

/** Keeps what the page provided, also while the visitor has not agreed yet. */
export class Access {
  private personalizer: Personalizer | undefined;
  private provider: TokenProvider | undefined;

  constructor() {
    setPageMarket({});
  }

  /** Begin to follow the visitor. Ends with the consent. */
  start(tracker: Tracker, signal: AbortSignal) {
    const personalizer = new Personalizer(signal);
    const { identity } = tracker;
    const update = () => personalizer.setPerson(describePerson(tracker));
    this.personalizer = personalizer;
    identity.onChange = update;
    signal.addEventListener(
      "abort",
      () => {
        identity.onChange = undefined;
        this.personalizer = undefined;
      },
      { once: true }
    );
    update();
    if (this.provider) {
      personalizer.setProvider(this.provider);
    }
    return personalizer;
  }

  setProvider(provider: TokenProvider) {
    this.provider = provider;
    this.personalizer?.setProvider(provider);
  }

  // oxlint-disable-next-line class-methods-use-this -- A part of the public access object.
  setMarket(given: Value) {
    const market = readMarket(given);
    if (market) {
      setPageMarket(market);
    }
  }
}
