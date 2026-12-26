import type { Fields } from "@ownside/core/values";

import { browserName } from "./browser.js";
import { sortKeys } from "./data.js";
import type { Extension } from "./extension.js";
import { orgKey } from "./jar.js";
import { sharePushSettings } from "./push-settings.js";
import { createRequest } from "./requests.js";
import type { Runtime } from "./runtime.js";
import { exactRecord } from "./schema.js";
import { pageStore } from "./storage.js";
import { base64FromBytes, bytesFromBase64 } from "./visitor-cookie.js";

const keyOf = (subscription: PushSubscription, name: PushEncryptionKeyName) =>
  base64FromBytes(new Uint8Array(subscription.getKey(name) ?? []));

const subscribe = async (
  publicKey: string,
  signal: AbortSignal
): Promise<Fields> => {
  if (!("serviceWorker" in navigator)) {
    throw new Error("Service workers are not supported in this browser.");
  }
  if (!("PushManager" in window) || !("Notification" in window)) {
    throw new Error("Push notifications are not supported in this browser.");
  }
  if (Notification.permission !== "granted") {
    throw new Error(
      "The user has not given permission to send push notifications."
    );
  }
  const registration = await navigator.serviceWorker.getRegistration();
  signal.throwIfAborted();
  if (!registration) {
    throw new Error("No service worker registration was found.");
  }
  const { pushManager } = registration;
  const request = () =>
    pushManager.subscribe({
      applicationServerKey: bytesFromBase64(publicKey),
      userVisibleOnly: true,
    });
  let subscription: PushSubscription;
  try {
    subscription = await request();
  } catch (error) {
    signal.throwIfAborted();
    // A subscription for an earlier key has to go first.
    const previous = await pushManager.getSubscription();
    signal.throwIfAborted();
    if (!previous || !(await previous.unsubscribe())) {
      throw error;
    }
    signal.throwIfAborted();
    subscription = await request();
  }
  return {
    endpoint: subscription.endpoint,
    keys: {
      auth: keyOf(subscription, "auth"),
      p256dh: keyOf(subscription, "p256dh"),
    },
  };
};

/** Register the browser for push messages from Journey Optimizer. */
export const pushExtension = (
  runtime: Runtime,
  visitor: () => Promise<string | null>
): Extension => {
  const { config, consent, edge, logger, signal } = runtime;
  const settings = config.pushNotifications;
  const store = pageStore(
    "localStorage",
    `${orgKey(config.orgId)}.pushNotifications.`,
    signal
  );
  const register = async () => {
    if (!settings) {
      throw new Error("Push notifications module is not configured.");
    }
    const ecid = await visitor();
    signal.throwIfAborted();
    const details = await subscribe(settings.vapidPublicKey, signal);
    signal.throwIfAborted();
    const token = JSON.stringify(sortKeys(details));
    const summary = `${ecid}${token}`;
    if (summary === store.read("subscriptionDetails")) {
      logger.info(
        "Subscription details have not changed. Not sending to the server."
      );
      return;
    }
    store.write("subscriptionDetails", summary);
    const event = runtime.createEvent();
    event.setData({
      pushNotificationDetails: [
        {
          appID: settings.appId,
          denylisted: false,
          identity: { id: ecid, namespace: { code: "ECID" } },
          platform: "web",
          token,
        },
      ],
    });
    event.finalize();
    await consent.granted();
    await edge.send(createRequest({ events: [event] }));
    await sharePushSettings({ ecid }, runtime);
  };
  return {
    commands: {
      sendPushSubscription: {
        rule: exactRecord({}),
        run: async () => {
          await register();
          return null;
        },
      },
    },
    hooks: {
      async start() {
        if (settings) {
          const { datastreamId, edgeBasePath, edgeDomain } = config;
          await sharePushSettings(
            {
              browser: browserName(navigator.userAgent),
              datasetId: settings.trackingDatasetId,
              datastreamId,
              edgeBasePath,
              edgeDomain,
            },
            runtime
          );
        }
      },
    },
    name: "Push Notifications",
  };
};
