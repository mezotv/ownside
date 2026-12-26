import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { decodeBase64Url } from "./base64.js";
import type { Goals } from "./goals.js";
import type { Logger } from "./logger.js";
import type { Network } from "./network.js";
import { hostOf, service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { Visitors } from "./visitor.js";

const promptDetails = { channel: "PUSH", target: "browser_prompt" };
export const hideName = "push_hide_until";
const shopifyWorker = "/a/wisepops/serviceWorker.js";
const usualWorker = "/serviceWorker.js";

const permissionOf = () => {
  try {
    if (
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !("Notification" in window)
    ) {
      return "unsupported";
    }
    return Notification.permission;
  } catch {
    return "unsupported";
  }
};

const prompt = async () => {
  try {
    return await Notification.requestPermission();
  } catch {
    return "default";
  }
};

interface Parts {
  activity: ActivityLog;
  goals: Goals;
  logger: Logger;
  network: Network;
  scope: Scope;
  site: WisepopsSite;
  visitor: Visitors;
}

/** Web push: the service worker, the browser prompt and the subscription. */
export const createPush = ({
  activity,
  goals,
  logger,
  network,
  scope,
  site,
  visitor,
}: Parts) => {
  const worker = Promise.withResolvers<ServiceWorkerRegistration | null>();
  let refused = false;
  let prompted = false;
  const state = () =>
    site.settings?.push?.enabled ? permissionOf() : "disabled";
  const key = () => decodeBase64Url(site.pushKey ?? "");
  const post = async (subscription: PushSubscription, visitorId: string) => {
    try {
      const { ok } = await network.fetch(`${service}/subscriptions`, {
        body: JSON.stringify({
          subscription,
          visitorId,
          websiteId: site.websiteId,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (ok) {
        return true;
      }
    } catch {
      // The message below covers a network failure as well.
    }
    logger.log("warn", "Failed to post push subscription");
    return false;
  };
  /** Resolves without a subscription when consent ended in the meantime. */
  const create = async ({ pushManager }: ServiceWorkerRegistration) => {
    if (!scope.active) {
      return;
    }
    const subscription = await pushManager.subscribe({
      applicationServerKey: key(),
      userVisibleOnly: true,
    });
    if (scope.active) {
      return subscription;
    }
    await Promise.allSettled([subscription.unsubscribe()]);
  };
  const subscribe = async (
    registration: ServiceWorkerRegistration,
    visitorId: string
  ) => {
    const subscription = await create(registration);
    if (subscription) {
      await post(subscription, visitorId);
      goals.subscribed();
    }
  };
  const hasOtherKey = ({ options }: PushSubscription) => {
    if (!options.applicationServerKey) {
      return false;
    }
    const current = new Uint8Array(options.applicationServerKey);
    const wanted = key();
    return (
      current.length !== wanted.length ||
      current.some((byte, index) => byte !== wanted[index])
    );
  };
  const replace = async (
    subscription: PushSubscription,
    registration: ServiceWorkerRegistration,
    visitorId: string
  ) => {
    let removed = false;
    try {
      removed = await subscription.unsubscribe();
    } catch {
      // The browser keeps the old subscription, which the check below reports.
    }
    if (!removed) {
      logger.log(
        "warn",
        "A push subscription with another key is still active"
      );
      return;
    }
    const next = await create(registration);
    if (next && !(await post(next, visitorId))) {
      await Promise.allSettled([next.unsubscribe()]);
    }
  };
  const stop = () => {
    refused = true;
    worker.resolve(null);
  };
  /** Bring the subscription in line with the account and the service. */
  const refresh = async (registration: ServiceWorkerRegistration) => {
    const { id, pushSubscribed } = await visitor.ready();
    const subscription = await registration.pushManager.getSubscription();
    if (!scope.active) {
      return;
    }
    if (!subscription) {
      await subscribe(registration, id);
    } else if (hasOtherKey(subscription)) {
      await replace(subscription, registration, id);
    } else if (pushSubscribed === false) {
      await post(subscription, id);
    }
  };
  return {
    /** Resolves with false when web push cannot work on this page. */
    available: async () => (await worker.promise) !== null,
    /** Do not show the prompt again for some days, or ever. */
    hidePrompt(days: number | null) {
      if (!scope.active) {
        return;
      }
      const until = new Date();
      until.setDate(until.getDate() + (days ?? 0));
      localStorage.setItem(
        hideName,
        days === null ? "never" : String(until.getTime())
      );
    },
    /** Ask the visitor. Returns false when there was no decision. */
    async request() {
      if (prompted) {
        return true;
      }
      if (refused) {
        return false;
      }
      prompted = true;
      activity.track("IMPRESSION", promptDetails);
      const answer = await prompt();
      if (!scope.active) {
        return false;
      }
      if (answer === "default") {
        prompted = false;
        return false;
      }
      if (answer === "denied") {
        activity.track("INTERACTION", {
          ...promptDetails,
          event: "DECLINE",
          subscribed: false,
        });
        return true;
      }
      const registration = await worker.promise;
      if (registration && scope.active) {
        activity.track("ENGAGEMENT", {
          ...promptDetails,
          event: "SUBSCRIBE",
          subscribed: true,
        });
        try {
          const { id } = await visitor.ready();
          await subscribe(registration, id);
        } catch {
          logger.log("warn", "Failed to create push subscription");
        }
      }
      return scope.active;
    },
    shouldPrompt() {
      if (
        !("Notification" in window) ||
        Notification.permission === "granted"
      ) {
        return false;
      }
      try {
        const until = localStorage.getItem(hideName);
        return (
          until === null ||
          (until !== "never" && !(Date.now() <= Number(until)))
        );
      } catch {
        return true;
      }
    },
    /** Register the service worker that the site itself serves. */
    async start() {
      const current = state();
      if (current !== "default" && current !== "granted") {
        stop();
        return;
      }
      const path = hostOf(window).Shopify
        ? shopifyWorker
        : (site.settings?.push?.service_worker_path ?? usualWorker);
      let registration: ServiceWorkerRegistration;
      try {
        registration = await navigator.serviceWorker.register(path);
      } catch {
        console.error("Failed to register Wisepops service worker");
        stop();
        return;
      }
      worker.resolve(registration);
      if (current === "granted") {
        try {
          await refresh(registration);
        } catch {
          logger.log("warn", "Failed to refresh push subscription");
        }
      }
    },
    state,
  };
};
export type Push = ReturnType<typeof createPush>;
