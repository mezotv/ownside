import type { Context } from "./state.js";

const timing = { again: 15_000, pause: 1500, probe: 3000 };
const attempts = 3;

/**
 * Find out whether the network is really gone. Browsers also report that they are offline when
 * a virtual network goes away, so the service is asked before the visitor sees a notice.
 */
export const watchConnectivity = (
  { changed, scope, session, state, wire }: Context,
  address: string
) => {
  let round = 0;
  let stop: (() => boolean) | undefined;

  const reach = async () => {
    try {
      await fetch(address, {
        cache: "no-store",
        credentials: "omit",
        method: "HEAD",
        mode: "no-cors",
        signal: AbortSignal.any([
          wire.signal,
          AbortSignal.timeout(timing.probe),
        ]),
      });
      return true;
    } catch {
      return false;
    }
  };
  const pause = async () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    scope.timeout(() => resolve(null), timing.pause);
    await promise;
  };
  /** The notice appears after one failure and leaves after several successes. */
  const check = async () => {
    round += 1;
    stop?.();
    const current = round;
    if (!session.current || (navigator.onLine && !state.offline)) {
      return;
    }
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) {
        // oxlint-disable-next-line no-await-in-loop -- The attempts are meant to be apart.
        await pause();
      }
      // oxlint-disable-next-line no-await-in-loop -- Each attempt depends on the one before.
      const isReached = await reach();
      if (!scope.active || current !== round) {
        return;
      }
      if (!isReached) {
        state.offline = true;
        changed();
        stop = scope.timeout(() => check(), timing.again);
        return;
      }
    }
    if (state.offline) {
      state.offline = false;
      state.endBlocked = false;
      state.toast = { key: "NETWORK_ONLINE" };
      changed();
    }
  };
  const listen = () => check();
  for (const name of ["offline", "online"]) {
    window.addEventListener(name, listen);
    scope.add(() => window.removeEventListener(name, listen));
  }
  return check;
};
