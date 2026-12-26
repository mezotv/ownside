import type { Plugin } from "@ownside/analytics-js/plugin";
import { fieldsOf, isText } from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import type { CustomerIoClient } from "./client.js";
import { deviceDelivery } from "./device-events.js";
import { DeviceStore } from "./device-record.js";
import { PushDevice } from "./push-device.js";
import {
  decodeVapidKey,
  isSupported,
  registerWorker,
  requireSupport,
} from "./push-worker.js";

export const webPushName = "Customer.io Web Push Plugin";

export interface WebPushOptions {
  enabled?: boolean;
  /** Path of the worker on your own site. */
  serviceWorkerUrl?: string;
  /** Where the worker reports deliveries and clicks. */
  trackUrl?: string;
  /** The public key that Customer.io shows for the workspace. */
  vapidPublicKey?: string;
}
export interface PushClick {
  /** The button, or empty for the notification itself. */
  action: string;
  customData: Fields | undefined;
  deliveryId: string;
}
export type SubscribeOptions = Pick<
  WebPushOptions,
  "serviceWorkerUrl" | "vapidPublicKey"
>;
export interface WebPush {
  /** Listen for clicks on notifications. The result stops it. */
  onClick: (listener: (click: PushClick) => void) => () => void;
  requestPermission: () => Promise<NotificationPermission>;
  /** Ask for permission, subscribe and register the device with the visitor. */
  subscribe: (options?: SubscribeOptions) => Promise<PushSubscriptionJSON>;
  subscription: () => Promise<PushSubscriptionJSON | null>;
  unsubscribe: () => Promise<void>;
}

const settle = async <Result>(task: Promise<Result>) => {
  await Promise.allSettled([task]);
};
const sameKey = (key: ArrayBuffer, wanted: Uint8Array) => {
  const bytes = new Uint8Array(key);
  return (
    bytes.length === wanted.length &&
    bytes.every((byte, index) => byte === wanted[index])
  );
};
const sayReady = (target: MessageEventSource | null | undefined) =>
  target?.postMessage({ type: "cio-webpush-ready" }, { targetOrigin: "*" });

const askPermission = async () => {
  requireSupport();
  return await Notification.requestPermission();
};

/** Subscribe one browser at a time, and report what the worker saw. */
class WebPushController implements WebPush {
  readonly #client: CustomerIoClient;
  readonly #device: PushDevice;
  readonly #listeners = new Set<(click: PushClick) => void>();
  readonly #options: WebPushOptions;
  readonly #store: DeviceStore;
  /** Subscriptions that the browser has not granted yet. */
  readonly #subscribing = new Set<Promise<null>>();
  #unsubscribing: Promise<void> | undefined;
  #warned = false;

  constructor(client: CustomerIoClient, options: WebPushOptions) {
    this.#client = client;
    this.#options = options;
    this.#store = new DeviceStore(
      options.serviceWorkerUrl ?? "/cio-webpush-sw.js",
      client.signal
    );
    this.#device = new PushDevice(client, this.#store);
  }

  start(signal: AbortSignal) {
    const device = this.#device;
    const worker = navigator.serviceWorker;
    this.#client.on("identify", device.identified);
    this.#client.on("reset", device.forgotten);
    this.#client.on(deviceDelivery, device.delivered);
    window.addEventListener("pagehide", device.leave, { signal });
    window.addEventListener("pageshow", device.returned, { signal });
    worker.addEventListener("message", this.#receive, { signal });
    worker.addEventListener(
      "controllerchange",
      () => sayReady(worker.controller),
      { signal }
    );
    sayReady(worker.controller);
    if (isSupported()) {
      device.reconcileQuietly();
    }
    signal.addEventListener("abort", () => this.#stop(), { once: true });
  }

  #stop() {
    this.#client.off("identify", this.#device.identified);
    this.#client.off("reset", this.#device.forgotten);
    this.#client.off(deviceDelivery, this.#device.delivered);
    this.#device.stop();
    this.#listeners.clear();
  }

  readonly onClick = (listener: (click: PushClick) => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly requestPermission = askPermission;

  readonly subscribe = async (options: SubscribeOptions = {}) => {
    const granted = Promise.withResolvers<null>();
    this.#subscribing.add(granted.promise);
    try {
      if (this.#unsubscribing) {
        await settle(this.#unsubscribing);
      }
      const subscription = await this.#subscribe(options);
      this.#grant(granted);
      return await this.#device.register(subscription, true);
    } finally {
      this.#grant(granted);
    }
  };

  #grant({ promise, resolve }: PromiseWithResolvers<null>) {
    this.#subscribing.delete(promise);
    resolve(null);
  }

  readonly unsubscribe = async () => {
    const earlier = [...this.#subscribing, this.#unsubscribing ?? []].flat();
    const run = async () => {
      await Promise.all(earlier.map(settle));
      const subscription = await this.#device.current();
      if (subscription && !(await subscription.unsubscribe())) {
        throw new Error("Browser unsubscribe failed.");
      }
      await this.#device.remove(subscription?.endpoint);
    };
    const running = run();
    this.#unsubscribing = running;
    try {
      await running;
    } finally {
      if (this.#unsubscribing === running) {
        this.#unsubscribing = undefined;
      }
    }
  };

  readonly subscription = async () => {
    try {
      const subscription = await this.#device.current();
      return subscription?.toJSON() ?? null;
    } catch {
      return null;
    }
  };

  async #subscribe(options: SubscribeOptions) {
    requireSupport();
    const key = options.vapidPublicKey ?? this.#options.vapidPublicKey;
    if (!key) {
      throw new Error("Web push requires a vapidPublicKey.");
    }
    const applicationServerKey = decodeVapidKey(key);
    const { signal } = this.#client;
    const permission = await this.requestPermission();
    signal.throwIfAborted();
    if (permission !== "granted") {
      throw new Error("Notification permission was not granted.");
    }
    const eu = this.#client.settings.cdnURL?.includes("cdp-eu.customer.io");
    const workerUrl = options.serviceWorkerUrl ?? this.#store.workerUrl;
    const { pushManager } = await registerWorker({
      signal,
      trackUrl:
        this.#options.trackUrl ?? `https://track${eu ? "-eu" : ""}.customer.io`,
      workerUrl,
    });
    signal.throwIfAborted();
    let existing: PushSubscription | null = await pushManager.getSubscription();
    signal.throwIfAborted();
    const moveBack = this.#store.move(workerUrl);
    const current = existing?.options.applicationServerKey;
    if (existing && current && !sameKey(current, applicationServerKey)) {
      await this.#replace(existing, pushManager);
      signal.throwIfAborted();
      existing = null;
    }
    const wanted = { applicationServerKey, userVisibleOnly: true };
    const request = async () => {
      const subscription = await pushManager.subscribe(wanted);
      if (signal.aborted && !existing) {
        await settle(subscription.unsubscribe());
      }
      signal.throwIfAborted();
      return subscription;
    };
    try {
      return await request();
    } catch (error) {
      signal.throwIfAborted();
      if (!existing && moveBack() && this.#client.user().id()) {
        this.#device.reconcileQuietly();
      }
      // Some browsers do not tell that the subscription has another key.
      const conflicts =
        error instanceof DOMException && error.name === "InvalidStateError";
      if (!existing || current || !conflicts) {
        throw error;
      }
      await this.#replace(existing, pushManager);
      signal.throwIfAborted();
      existing = null;
      return await request();
    }
  }

  async #replace(existing: PushSubscription, pushManager: PushManager) {
    const { endpoint } = existing;
    if (!(await existing.unsubscribe())) {
      const remaining = await pushManager.getSubscription();
      if (remaining?.endpoint === endpoint) {
        throw new Error("Browser unsubscribe failed.");
      }
    }
    await this.#device.remove(endpoint);
  }

  readonly #receive = (message: MessageEvent<Value>) => {
    const { action, customData, deliveryId, title, type } = fieldsOf(
      message.data
    );
    if (type === "cio-webpush-subscriptionchange") {
      this.#device.reconcileQuietly(true);
    }
    if (type === "cio-webpush-check-ready") {
      sayReady(message.source);
    }
    // A message for the previous visitor must not reach the page.
    if (!isText(deliveryId) || this.#device.changedUser) {
      return;
    }
    const custom = this.#checkCustomData(customData);
    if (type === "cio-webpush-click" && isText(action)) {
      const detail = { action, customData: custom, deliveryId };
      window.dispatchEvent(new CustomEvent("cio:webpush:click", { detail }));
      for (const listener of this.#listeners) {
        try {
          listener(detail);
        } catch (error) {
          console.warn("Customer.io web push click callback failed:", error);
        }
      }
    }
    if (type === "cio-webpush-received") {
      const detail = {
        customData: custom,
        deliveryId,
        title: isText(title) ? title : "",
      };
      window.dispatchEvent(new CustomEvent("cio:webpush:received", { detail }));
    }
  };

  #checkCustomData(data: Value) {
    if (data === undefined) {
      return;
    }
    const fields = fieldsOf(data);
    if (fields === data) {
      return fields;
    }
    if (!this.#warned) {
      this.#warned = true;
      console.warn("Customer.io web push: ignoring malformed custom data.");
    }
  }
}

/** Let the page subscribe to notifications from Customer.io. */
export const webPushMessages = (
  client: CustomerIoClient,
  options: WebPushOptions
): Plugin => {
  let stop: AbortController | undefined;
  return {
    isLoaded: () => Boolean(stop),
    load() {
      if (!("serviceWorker" in navigator)) {
        return;
      }
      const controller = new WebPushController(client, options);
      stop = new AbortController();
      const { signal } = client;
      controller.start(AbortSignal.any([stop.signal, signal]));
      client.webPush = controller;
    },
    name: webPushName,
    type: "utility",
    unload() {
      stop?.abort();
      client.webPush = undefined;
    },
    version: "1.0.0",
  };
};
