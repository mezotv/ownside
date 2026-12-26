import type { EventContext } from "@ownside/analytics-js/context";
import { fieldsOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";

import { browserVersion } from "./browser-version.js";
import type { CustomerIoClient } from "./client.js";
import { deviceCreated, deviceDeleted, outcomes } from "./device-events.js";
import { nextStamp } from "./device-record.js";
import type { DeviceRecord, DeviceStore, Stamp } from "./device-record.js";
import { isSupported, requireSupport, workerOf } from "./push-worker.js";

const week = 604_800_000;
const mostAttempts = 20;
const firstDelay = 30_000;
const longestDelay = 3_600_000;

const settle = async (task: Promise<void>) => {
  await Promise.allSettled([task]);
};
const describe = (subscription: PushSubscription): Fields => {
  const { expirationTime } = subscription;
  return {
    ...browserVersion(),
    origin: location.origin,
    webpush_expiration_time:
      expirationTime !== null &&
      Number.isSafeInteger(expirationTime) &&
      expirationTime >= 0
        ? expirationTime
        : null,
  };
};
const readSubscription = (subscription: PushSubscription) => {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error("Web push subscription is missing its endpoint or keys.");
  }
  const { auth, p256dh } = json.keys;
  return { auth, endpoint: json.endpoint, json, p256dh };
};
const eventOptions = (
  token: string,
  userId: string,
  { webpush_event_ms, webpush_seq }: Stamp
): Fields => ({
  context: {
    device: { token, type: "web", webpush_event_ms, webpush_seq },
  },
  timestamp: new Date(webpush_event_ms),
  userId,
});

/** Keeps the device at Customer.io equal to the subscription and the visitor. */
export class PushDevice {
  /** The visitor who had the device when the page opened. */
  #owner: string | undefined;
  #ownerLeft = false;
  readonly #client: CustomerIoClient;
  #cancelRetry: (() => void) | undefined;
  #stopped = false;
  readonly #store: DeviceStore;
  #tail: Promise<void> = Promise.resolve();
  readonly #waiting = new Set<PromiseWithResolvers<null>>();

  constructor(client: CustomerIoClient, store: DeviceStore) {
    this.#client = client;
    this.#store = store;
    this.#owner = store.read()?.userId ?? this.#userId;
    this.#ownerLeft = this.#isOther();
  }

  get changedUser() {
    return this.#ownerLeft || this.#isOther();
  }
  get #userId() {
    return this.#client.user().id() || undefined;
  }
  #isOther() {
    return this.#owner !== undefined && this.#owner !== this.#userId;
  }

  /** Work that consent cancelled is no failure. */
  readonly #report = <Reason>(error: Reason) => {
    if (!this.#client.signal.aborted) {
      console.warn("Customer.io web push:", error);
    }
  };
  /** Number the next event. Withdrawal during the wait cancels the event. */
  async #nextStamp(endpoint: string) {
    const { signal } = this.#client;
    const stamp = await nextStamp(endpoint, signal);
    signal.throwIfAborted();
    return stamp;
  }

  readonly identified = () => {
    this.#ownerLeft ||= this.#isOther();
    if (!this.#userId) {
      return;
    }
    if (this.#waiting.size) {
      for (const { resolve } of this.#waiting) {
        resolve(null);
      }
      this.#waiting.clear();
    } else {
      this.reconcileQuietly();
    }
  };
  /** The visitor signed out, so the device no longer belongs to them. */
  readonly forgotten = () => {
    this.#ownerLeft = true;
    quietly(
      this.#inOrder(async () => {
        const record = this.#store.read();
        if (record?.userId) {
          await this.#delete(record);
          this.#store.write({ endpoint: record.endpoint, userId: null });
        }
      }),
      this.#report
    );
  };
  readonly leave = ({ persisted }: { persisted: boolean }) => {
    if (!persisted) {
      this.#abandon();
    }
  };
  readonly returned = ({ persisted }: { persisted: boolean }) => {
    if (persisted) {
      this.identified();
    }
  };
  stop() {
    this.#stopped = true;
    this.#cancelRetry?.();
    this.#abandon();
  }
  #abandon() {
    for (const { reject } of this.#waiting) {
      reject(
        new Error(
          "Web push registration requires analytics.identify(userId) before the page closes."
        )
      );
    }
    this.#waiting.clear();
  }

  async current() {
    requireSupport();
    const { workerUrl } = this.#store;
    const found = await navigator.serviceWorker.getRegistration(workerUrl);
    const worker = workerOf(found);
    const { pathname } = new URL(workerUrl, location.href);
    return worker && new URL(worker.scriptURL).pathname === pathname
      ? ((await found?.pushManager.getSubscription()) ?? null)
      : null;
  }

  readonly reconcileQuietly = (force = false) => {
    quietly(this.#reconcile(force), this.#report);
  };

  /** Finish what an earlier page left, then register what changed. */
  async #reconcile(force: boolean) {
    if (!isSupported()) {
      return;
    }
    const subscription = await this.current();
    await this.#tail;
    if (this.#store.read()?.pendingDelete) {
      await this.#inOrder(async () => {
        const record = this.#store.read();
        if (record?.pendingDelete) {
          await this.#delete(record);
          this.#store.write({ endpoint: record.endpoint, userId: null });
        }
      });
    }
    if (
      subscription &&
      this.#userId &&
      (force || !this.#isCurrent(subscription, this.#userId))
    ) {
      await this.register(subscription, force);
    }
  }

  #isCurrent(subscription: PushSubscription, userId: string) {
    const record = this.#store.read();
    return (
      record?.endpoint === subscription.endpoint &&
      record.userId === userId &&
      record.registered !== false &&
      !record.pendingDelete &&
      record.attributesFingerprint === JSON.stringify(describe(subscription))
    );
  }

  /** Tell Customer.io about the subscription, once the visitor is known. */
  async register(subscription: PushSubscription, force: boolean) {
    const { auth, endpoint, json, p256dh } = readSubscription(subscription);
    if (!this.#userId) {
      const known = Promise.withResolvers<null>();
      this.#waiting.add(known);
      await known.promise;
    }
    await this.#inOrder(async () => {
      const userId = this.#userId;
      if (!userId) {
        throw new Error("Web push requires an identified user.");
      }
      if (!force && this.#isCurrent(subscription, userId)) {
        return;
      }
      const previous = this.#store.read();
      if (
        previous &&
        (previous.pendingDelete ||
          previous.endpoint !== endpoint ||
          previous.userId !== userId)
      ) {
        this.#store.write(previous);
        await this.#delete(previous);
        this.#store.write({ endpoint: previous.endpoint, userId: null });
      }
      const record = this.#store.read();
      const unfinished =
        record?.endpoint === endpoint &&
        record.userId === userId &&
        !record.pendingDelete
          ? record.pendingCreate
          : undefined;
      const stamp = unfinished ?? (await this.#nextStamp(endpoint));
      this.#store.write({
        endpoint,
        pendingCreate: stamp,
        registered: false,
        userId,
      });
      const attributes = describe(subscription);
      const context = await this.#client.track(
        deviceCreated,
        {
          user_agent: navigator.userAgent,
          webpush_auth: auth,
          webpush_p256dh: p256dh,
          ...attributes,
        },
        eventOptions(endpoint, userId, stamp)
      );
      if (!outcomes.isAccepted(context)) {
        throw new Error(
          "Web push device registration was not accepted; retry subscribe."
        );
      }
      this.#owner ??= userId;
      this.#store.write({
        attributesFingerprint: JSON.stringify(attributes),
        endpoint,
        userId,
      });
    });
    return json;
  }

  /** The browser has no subscription any more. Remove the device as well. */
  async remove(endpoint?: string) {
    if (this.#client.signal.aborted) {
      this.#store.forget();
      return;
    }
    await this.#inOrder(async () => {
      const record = this.#store.read();
      const address = record?.endpoint ?? endpoint;
      if (!address) {
        return;
      }
      const device = {
        ...record,
        endpoint: address,
        userId: record?.userId ?? this.#userId ?? null,
      };
      this.#store.write(device);
      await this.#delete(device);
      this.#store.forget();
    });
  }

  async #inOrder(task: () => Promise<void>) {
    const previous = this.#tail;
    const run = async () => {
      await previous;
      this.#client.signal.throwIfAborted();
      await task();
    };
    const running = run();
    // The caller reports a failure. The next task runs anyway.
    this.#tail = settle(running);
    await running;
  }

  /** Delete the device, and remember that until Customer.io accepts it. */
  async #delete(record: DeviceRecord) {
    const { endpoint, pendingDelete, userId } = record;
    if (!userId) {
      return;
    }
    const stamp = pendingDelete ?? (await this.#nextStamp(endpoint));
    const attempts = pendingDelete?.attempts ?? 0;
    if (
      Date.now() - stamp.webpush_event_ms >= week ||
      attempts >= mostAttempts
    ) {
      this.#store.write({ endpoint, userId: null });
      return;
    }
    const due = pendingDelete?.nextAttempt ?? 0;
    if (due > Date.now()) {
      this.#retryAt(due);
      throw new Error("Web push device deletion is waiting for its next try.");
    }
    const nextAttempt = Date.now() + firstDelay;
    this.#store.write({ ...record, pendingDelete: { ...stamp, nextAttempt } });
    this.#retryAt(nextAttempt);
    const context = await this.#client.track(
      deviceDeleted,
      {},
      { ...eventOptions(endpoint, userId, stamp), anonymousId: null }
    );
    const now = this.#store.read()?.pendingDelete;
    if (
      now?.webpush_seq === stamp.webpush_seq &&
      (now.attempts ?? 0) === attempts
    ) {
      this.delivered(context);
    }
    if (!outcomes.isAccepted(context) && !outcomes.isRefused(context)) {
      throw new Error("Web push device deletion was not accepted.");
    }
    this.#cancelRetry?.();
  }

  #retryAt(time: number) {
    this.#cancelRetry?.();
    if (!this.#stopped) {
      const delay = Math.max(0, time - Date.now());
      this.#cancelRetry = later(this.#client.signal, delay, () =>
        this.reconcileQuietly()
      );
    }
  }

  /** Follow a deletion that another attempt delivered or failed to deliver. */
  readonly delivered = (context: EventContext) => {
    const { event } = context;
    const record = this.#store.read();
    const deletion = record?.pendingDelete;
    const { token, webpush_event_ms, webpush_seq } = fieldsOf(
      event.context.device
    );
    if (
      event.event !== deviceDeleted ||
      !deletion ||
      record.userId !== event.userId ||
      record.endpoint !== token ||
      deletion.webpush_seq !== webpush_seq ||
      deletion.webpush_event_ms !== webpush_event_ms
    ) {
      return;
    }
    const attempts = (deletion.attempts ?? 0) + 1;
    if (
      outcomes.isAccepted(context) ||
      outcomes.isRefused(context) ||
      attempts >= mostAttempts ||
      Date.now() - deletion.webpush_event_ms >= week
    ) {
      this.#cancelRetry?.();
      this.#store.write({ endpoint: record.endpoint, userId: null });
      if (!this.#stopped) {
        this.reconcileQuietly();
      }
      return;
    }
    const nextAttempt = Math.min(
      Date.now() + Math.min(longestDelay, firstDelay * 2 ** (attempts - 1)),
      deletion.webpush_event_ms + week
    );
    this.#store.write({
      ...record,
      pendingDelete: { ...deletion, attempts, nextAttempt },
    });
    this.#retryAt(nextAttempt);
  };
}
