import { pendingWork } from "@ownside/core/client";
import { hiddenFrame } from "@ownside/core/frames";
import { tryBeacon } from "@ownside/core/transport";

import { followInstructions } from "./server-response.js";

export interface Hit {
  body?: string;
  /** The address is a server container, which may answer with further requests. */
  container?: boolean;
  /** What to send when the first address cannot be reached. */
  fallback?: Hit;
  /** Load the address as an image, which reports a failure to the page. */
  image?: boolean;
  method?: "GET" | "POST";
  /** The response tells whether the request succeeded. */
  readable?: boolean;
  url: string;
}

const loadImage = async (url: string) => {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return true;
  } catch {
    return false;
  }
};

const request = async (
  { body, container = false, method = "POST", readable = container, url }: Hit,
  signal: AbortSignal
) => {
  try {
    const response = await fetch(url, {
      body: body ?? null,
      credentials: "include",
      keepalive: true,
      method,
      mode: readable ? "cors" : "no-cors",
      redirect: "follow",
    });
    if (container) {
      await followInstructions(response, url, signal);
    }
    return response.type === "opaque" || response.ok;
  } catch {
    return false;
  }
};

/** Try each address until one of them answers. */
const deliver = async (hit: Hit, signal: AbortSignal) => {
  let current: Hit | undefined = hit;
  while (current && !signal.aborted) {
    const attempt: Hit = current;
    // oxlint-disable-next-line no-await-in-loop -- The next address depends on the result.
    const delivered = await (attempt.image
      ? loadImage(attempt.url)
      : request(attempt, signal));
    current = delivered ? undefined : attempt.fallback;
  }
};

/** Send hits, and keep sending while the page closes. */
export const transport = (signal: AbortSignal) => {
  const pending = pendingWork();
  const { promise: stopped, resolve } = Promise.withResolvers<null>();
  signal.addEventListener("abort", () => resolve(null), { once: true });
  let closing = false;
  const send = (hit: Hit, settled?: () => void) => {
    if (signal.aborted) {
      return;
    }
    // Some browsers cancel fetch when the page closes, but not beacons.
    const beacons = closing && !hit.image && hit.method !== "GET";
    if (beacons && tryBeacon(hit.url, hit.body)) {
      settled?.();
      return;
    }
    void pending.track(
      (async () => {
        await deliver(hit, signal);
        if (!signal.aborted) {
          settled?.();
        }
      })()
    );
  };
  return {
    /** Prefer beacons from now on. */
    close(value: boolean) {
      closing = value;
    },
    frame(url: string, attributes: Record<string, string> = {}) {
      void hiddenFrame(signal, { attributes, url });
    },
    send,
    async settled() {
      // Nobody waits for an answer after a withdrawal.
      await Promise.race([pending.settled(), stopped]);
      // Tracked work may have sent hits of its own.
      await Promise.race([pending.settled(), stopped]);
    },
    /** Work that ends in a hit. */
    track: pending.track,
  };
};
export type Transport = ReturnType<typeof transport>;
