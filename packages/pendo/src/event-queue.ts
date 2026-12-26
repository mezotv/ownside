import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import type { Deliver, Parcel } from "./deliver.js";
import { limitsFor, pack, takePackages } from "./packing.js";
import { accountParameter } from "./partner.js";
import { createSendQueue } from "./send-queue.js";
import type { SignedMetadata } from "./signed-metadata.js";
import type { TrackedEvent } from "./topics.js";
import type { UnsentParcels } from "./unsent.js";
import { parcelLifetime } from "./unsent.js";

export interface FlushOptions {
  /** The page went to the background and may never come back. */
  hidden?: boolean;
  /** The page is going away now. */
  unload?: boolean;
}
export interface QueueContext {
  apiKeys: string[];
  deliver: Deliver;
  /** Read for every flush. False drops what waits. */
  isUnlocked: () => boolean;
  /** Partners of Pendo name the account of every request. */
  isPartner?: boolean;
  postOnly: () => boolean;
  signal: AbortSignal;
  signed: SignedMetadata;
  /** Present when the page asks to keep unsent events in localStorage. */
  unsent?: UnsentParcels | undefined;
}
interface QueueOptions extends QueueContext {
  beacon: string;
  /** Events with different values never travel together. */
  separateBy?: ((event: Fields) => Value)[] | undefined;
  /** Pack early, so that a full package never grows. */
  packsEarly?: boolean;
  parameters?: Fields;
}

const separate = (events: Fields[], read: (event: Fields) => Value) => {
  const groups: Fields[][] = [];
  for (const event of events) {
    const last = groups.at(-1);
    const [first] = last ?? [];
    if (last && first && read(first) === read(event)) {
      last.push(event);
    } else {
      groups.push([event]);
    }
  }
  return groups;
};
/** Collect events for one endpoint and send them together. */
export const createEventQueue = ({
  apiKeys,
  beacon,
  deliver,
  isPartner = false,
  isUnlocked,
  packsEarly = false,
  parameters = {},
  postOnly,
  separateBy = [],
  signal,
  signed,
  unsent,
}: QueueOptions) => {
  let waiting: TrackedEvent[] = [];
  let packages: Fields[][] = [];
  let saved = false;
  const queues = apiKeys.map((apiKey) =>
    createSendQueue<Parcel>({
      async send(parcel, leaving, failures) {
        if (!isUnlocked() || Date.now() - parcel.time > parcelLifetime) {
          return;
        }
        const attempt = failures
          ? { ...parcel, parameters: { ...parcel.parameters, rt: failures } }
          : parcel;
        await deliver(apiKey, attempt, leaving);
      },
      signal,
    })
  );
  const overhead = () => {
    const signature = signed.current();
    return signature
      ? signature.jwt.length + signature.signingKeyName.length
      : 0;
  };
  const toParcels = (events: Fields[]): Parcel[] =>
    pack(events).map(({ events: packed, jzb }) => {
      const [first] = packed;
      const { source } = fieldsOf(first?.props);
      const account = isPartner
        ? accountParameter(first?.account_id, first?.oem_account_id)
        : undefined;
      return {
        beacon,
        jzb,
        parameters: {
          ...parameters,
          ...(source ? { source } : undefined),
          ...account,
        },
        signature: signed.current(),
        size: jzb.length + overhead(),
        time: Number(first?.browser_time) || Date.now(),
        types: [...new Set(packed.map(({ type }) => String(type)))],
      };
    });
  const left = unsent?.take(beacon) ?? [];
  if (isUnlocked()) {
    for (const queue of queues) {
      queue.push(...left);
    }
  }
  return {
    clear() {
      waiting = [];
      packages = [];
      for (const queue of queues) {
        queue.clear();
      }
    },
    /** Events that can still change, such as a click that turns out to do nothing. */
    events: () => [...packages.flat(), ...waiting],
    flush({ hidden = false, unload = false }: FlushOptions = {}) {
      const leaving = hidden || unload;
      saved &&= leaving;
      let groups = [...packages, waiting].filter((list) => list.length > 0);
      for (const read of isPartner
        ? [(event: Fields) => event.account_id, ...separateBy]
        : separateBy) {
        groups = groups.flatMap((list) => separate(list, read));
      }
      waiting = [];
      packages = [];
      const parcels = isUnlocked()
        ? groups.flatMap((group) => toParcels(group))
        : [];
      if (unsent && (unload || (hidden && saved))) {
        saved = true;
        for (const queue of queues) {
          queue.add(...parcels);
        }
        return queues[0]?.items() ?? [];
      }
      for (const queue of queues) {
        if (leaving) {
          queue.drain(parcels, unload);
        } else {
          queue.push(...parcels);
        }
      }
      return [];
    },
    /** Drop events of types that may no longer be sent. */
    keep(allows: (type: string) => boolean) {
      const allowed = (event: Fields) => allows(String(event.type));
      waiting = waiting.filter((event) => allowed(event));
      packages = packages.map((list) => list.filter((event) => allowed(event)));
      for (const queue of queues) {
        queue.keep(
          ({ types }) => types?.every((type) => allows(type)) ?? false
        );
      }
    },
    push(event: TrackedEvent) {
      waiting.push(event);
      if (packsEarly) {
        packages.push(
          ...takePackages(waiting, limitsFor(postOnly(), overhead()))
        );
      }
    },
    async settled() {
      await Promise.all(queues.map((queue) => queue.settled()));
    },
  };
};
export type EventQueue = ReturnType<typeof createEventQueue>;
