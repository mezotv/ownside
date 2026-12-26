import { later } from "@ownside/core/client";

export const isSupported = () =>
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;
export const requireSupport = () => {
  if (!isSupported()) {
    throw new Error(
      "Web push requires a supported browser on HTTPS or localhost."
    );
  }
};

export const workerOf = (registration: ServiceWorkerRegistration | undefined) =>
  registration?.active ?? registration?.waiting ?? registration?.installing;

/** Decode the public key. Browsers accept only an uncompressed P-256 point. */
export const decodeVapidKey = (key: string) => {
  const text = atob(key.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(text, (letter) => letter.codePointAt(0) ?? 0);
  if (bytes.length !== 65 || bytes[0] !== 4) {
    throw new Error(
      "VAPID public key must be a 65-byte uncompressed P-256 point."
    );
  }
  return bytes;
};

const activated = async (
  registration: ServiceWorkerRegistration,
  signal: AbortSignal
) => {
  if (registration.active?.state === "activated") {
    return;
  }
  const worker =
    registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) {
    throw new Error("Web push service worker is unavailable.");
  }
  const { promise, reject, resolve } = Promise.withResolvers<boolean>();
  const check = () => {
    if (worker.state === "activated") {
      resolve(true);
    } else if (worker.state === "redundant") {
      reject(new Error("Web push service worker activation failed."));
    }
  };
  worker.addEventListener("statechange", check, { signal });
  check();
  await promise;
};

export interface WorkerSetup {
  signal: AbortSignal;
  trackUrl: string;
  workerUrl: string;
}
/** Register the site's worker, unless another one already has its scope. */
export const registerWorker = async ({
  signal,
  trackUrl,
  workerUrl,
}: WorkerSetup) => {
  const address = new URL(workerUrl, location.href);
  if (address.origin !== location.origin) {
    throw new Error("Web push service worker must be same-origin.");
  }
  const existing = await navigator.serviceWorker.getRegistration(address.href);
  const worker = workerOf(existing);
  if (
    worker &&
    existing?.scope === new URL("./", address).href &&
    new URL(worker.scriptURL).pathname !== address.pathname
  ) {
    throw new Error(
      "Web push would replace an existing service worker. Integrate push handlers into that worker or use a worker in a dedicated scope."
    );
  }
  address.searchParams.set("track", trackUrl);
  // Without this, Customer.io's own worker file loads code from its servers.
  address.searchParams.set("runtime", "off");
  const { promise: late, reject } = Promise.withResolvers<never>();
  const cancel = later(signal, 30_000, () =>
    reject(
      new Error("Web push service worker did not activate within 30 seconds.")
    )
  );
  const register = async () => {
    const registration = await navigator.serviceWorker.register(
      address.pathname + address.search
    );
    await activated(registration, signal);
    return registration;
  };
  try {
    return await Promise.race([register(), late]);
  } finally {
    cancel();
  }
};
