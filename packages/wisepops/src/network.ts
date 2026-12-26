import { tryBeacon } from "@ownside/core/transport";
import type { Scope } from "@ownside/widget/scope";

/** Let the browser finish what already waits. */
export const nextTask = () => {
  const { promise, resolve } = Promise.withResolvers<null>();
  setTimeout(() => resolve(null), 0);
  return promise;
};

/** Send requests while the client is active, and keep track of open ones. */
export const createNetwork = (scope: Scope) => {
  const active = new Set<Promise<void>>();
  const track = async (work: Promise<void>) => {
    active.add(work);
    try {
      await work;
    } finally {
      active.delete(work);
    }
  };
  const controller = new AbortController();
  scope.add(() => controller.abort());
  return {
    beacon: (url: string, body: BodyInit) =>
      scope.active && tryBeacon(url, body),
    /** Send a request. Nothing leaves the page after the client was disposed. */
    async fetch(url: string, init: RequestInit = {}) {
      if (!scope.active) {
        throw new Error("Wisepops is not active");
      }
      const answer = fetch(
        url,
        // A request that must survive the page must also survive the client.
        init.keepalive ? init : { signal: controller.signal, ...init }
      );
      const settled = async () => {
        await Promise.allSettled([answer]);
      };
      const [response] = await Promise.all([answer, track(settled())]);
      return response;
    },
    /** Wait for open requests and for those that follow from their answers. */
    async settled() {
      do {
        // oxlint-disable-next-line no-await-in-loop -- An answer can start the next request.
        await Promise.allSettled(active);
        // oxlint-disable-next-line no-await-in-loop -- An answer can start the next request.
        await nextTask();
      } while (active.size);
    },
    track,
  };
};
export type Network = ReturnType<typeof createNetwork>;
export const formType = { "Content-Type": "application/x-www-form-urlencoded" };
