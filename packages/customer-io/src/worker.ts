import { fieldsOf, isNumber, isText } from "@ownside/analytics-js/values";
import type { Value } from "@ownside/analytics-js/values";

import { readPush, readPushData, secureUrl } from "./worker-notification.js";
import type { PushData } from "./worker-notification.js";
import { syncTag, WorkerReports } from "./worker-reports.js";
import type {
  NotificationClick,
  Page,
  PushEvent,
  WorkerScope,
} from "./worker-scope.js";

export type { WorkerScope } from "./worker-scope.js";

export interface WorkerOptions {
  /** Take over pages at once. Turn it off if your worker decides this itself. */
  lifecycle?: boolean;
  /** Where to report deliveries and clicks. It defaults to ?track= in the address. */
  trackUrl?: string;
}

const customerIoHosts = new Set(["track.customer.io", "track-eu.customer.io"]);
const report = (message: string, error: string) =>
  console.warn(`Customer.io web push: ${message}`, error);

/** Handles notifications for one worker. */
class PushWorker {
  /** Clicks that wait until the page listens, by page. */
  readonly #clicks = new Map<string, Set<() => void>>();
  readonly #reports: WorkerReports;
  readonly #scope: WorkerScope;
  readonly #trackUrl: string | undefined;

  constructor(scope: WorkerScope, trackUrl: string | undefined) {
    this.#scope = scope;
    this.#trackUrl = trackUrl;
    this.#reports = new WorkerReports(scope, Boolean(trackUrl));
  }

  start(lifecycle: boolean) {
    const scope = this.#scope;
    if (lifecycle) {
      scope.addEventListener("install", (event) =>
        event.waitUntil(scope.skipWaiting())
      );
      scope.addEventListener("activate", (event) =>
        event.waitUntil(scope.clients.claim())
      );
    }
    scope.addEventListener("sync", (event) => {
      if (event.tag === syncTag) {
        event.waitUntil(this.#retry());
      }
    });
    scope.addEventListener("push", (event) => this.#push(event));
    scope.addEventListener("message", ({ data, source }) => {
      if (source && fieldsOf(data).type === "cio-webpush-ready") {
        for (const finish of this.#clicks.get(source.id) ?? []) {
          finish();
        }
      }
    });
    scope.addEventListener("notificationclick", (event) => this.#click(event));
    scope.addEventListener("pushsubscriptionchange", (event) => {
      event.waitUntil(
        this.#subscribeAgain(event.oldSubscription, event.newSubscription)
      );
    });
    this.#reports.send(false);
  }

  /** A failure asks the browser to run the background sync again. */
  async #retry() {
    if (await this.#reports.send(false)) {
      throw new Error("Customer.io web push reports are waiting");
    }
  }

  #push(event: PushEvent) {
    let payload: Value;
    try {
      payload = event.data?.json();
    } catch {
      // Another sender's message need not be JSON.
    }
    event.waitUntil(this.#show(payload));
  }

  async #show(payload: Value) {
    const sending = this.#reports.send();
    const push = readPush(payload);
    if (push) {
      const { badgeCount, data, options, title } = push;
      await this.#scope.registration.showNotification(title, options);
      // Chrome shows a notification of its own if the system is too slow.
      const { promise: settled, resolve } = Promise.withResolvers<boolean>();
      setTimeout(() => resolve(true), 250);
      await Promise.all([
        settled,
        this.#report(data, "delivered"),
        this.#badge(badgeCount),
        this.#tellPages(data, title),
      ]);
    }
    await sending;
  }

  async #badge(count: Value) {
    const { navigator } = this.#scope;
    if (!isNumber(count) || !Number.isInteger(count)) {
      return;
    }
    if (count < 0 || count > 99_999) {
      return;
    }
    try {
      await (count
        ? navigator?.setAppBadge?.(count)
        : navigator?.clearAppBadge?.());
    } catch (error) {
      report("the app badge failed", String(error));
    }
  }

  async #tellPages(data: PushData, title: string) {
    const pages = await this.#scope.clients.matchAll({ type: "window" });
    for (const page of pages) {
      page.postMessage(
        {
          customData: data.custom_data,
          deliveryId: data.delivery_id,
          title,
          type: "cio-webpush-received",
        },
        []
      );
    }
  }

  /** A proxy on the site's own host wins over the address in the push. */
  #reportHost(pushed: string | undefined) {
    const own = this.#trackUrl;
    const { href } = this.#scope.location;
    const isProxy =
      own &&
      URL.canParse(own, href) &&
      !customerIoHosts.has(new URL(own, href).hostname);
    return isProxy ? own : (secureUrl(pushed) && pushed) || own;
  }

  async #report(data: PushData, event: "delivered" | "opened", action = "") {
    const host = this.#reportHost(data.track_url);
    if (!host) {
      return;
    }
    const body = {
      delivery_id: data.delivery_id,
      device_id: data.device_id,
      event,
      ...(action && { action }),
      timestamp: Math.floor(Date.now() / 1000),
    };
    try {
      await this.#reports.add(`${host.replace(/\/$/u, "")}/push/events`, body);
    } catch (error) {
      report("a report failed", String(error));
    }
  }

  #click(event: NotificationClick) {
    const { action, notification } = event;
    const data = readPushData(notification.data);
    if (!data) {
      return;
    }
    notification.close();
    const button = data.actions.find((item) => item.action === action);
    const { origin } = this.#scope.location;
    const address =
      secureUrl(button?.url, origin) ?? secureUrl(data.link, origin) ?? "/";
    // The browser allows a new window only right away.
    const opened = this.#scope.clients.openWindow(address);
    event.waitUntil(this.#finishClick(opened, data, action));
  }

  async #finishClick(
    opened: Promise<Page | null>,
    data: PushData,
    action: string
  ) {
    await Promise.all([
      this.#report(data, "opened", action),
      this.#handOver(opened, data, action),
    ]);
  }

  /** Tell the opened page about the click as soon as it listens. */
  async #handOver(
    opened: Promise<Page | null>,
    data: PushData,
    action: string
  ) {
    try {
      const page = await opened;
      if (page && (await this.#isReady(page))) {
        page.postMessage(
          {
            action,
            customData: data.custom_data,
            deliveryId: data.delivery_id,
            type: "cio-webpush-click",
          },
          []
        );
      }
    } catch (error) {
      report("a click did not reach the page", String(error));
    }
  }

  async #isReady(page: Page) {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const finish = () => resolve(true);
    const waiting = this.#clicks.get(page.id) ?? new Set();
    this.#clicks.set(page.id, waiting.add(finish));
    const timer = setTimeout(() => resolve(false), 10_000);
    try {
      page.postMessage({ type: "cio-webpush-check-ready" }, []);
      return await promise;
    } finally {
      clearTimeout(timer);
      waiting.delete(finish);
      if (!waiting.size) {
        this.#clicks.delete(page.id);
      }
    }
  }

  async #subscribeAgain(
    previous?: PushSubscription | null,
    current?: PushSubscription | null
  ) {
    const { clients, registration } = this.#scope;
    if (!current && previous) {
      const { applicationServerKey, userVisibleOnly } = previous.options;
      await registration.pushManager.subscribe({
        applicationServerKey,
        userVisibleOnly,
      });
    }
    const pages = await clients.matchAll({
      includeUncontrolled: true,
      type: "window",
    });
    for (const page of pages) {
      page.postMessage({ type: "cio-webpush-subscriptionchange" }, []);
    }
  }
}

/** Show Customer.io's notifications from your own service worker. */
export const installCustomerIoWorker = (
  scope: WorkerScope,
  { lifecycle = true, trackUrl }: WorkerOptions = {}
) => {
  const { searchParams } = new URL(scope.location.href);
  const track = trackUrl ?? searchParams.get("track") ?? undefined;
  new PushWorker(scope, isText(track) ? track : undefined).start(lifecycle);
};
