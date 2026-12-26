import type { Host } from "./host.js";

const activity = ["click", "keydown", "wheel", "touchstart", "pointerdown"];
const longest = 3_600_000;

/** Reload flags on a schedule. The schedule slows down while nobody uses the page. */
export const refreshFlags = (host: Host, reload: () => void) => {
  let controller: AbortController | undefined;
  let interval: number | undefined;
  let wait = 0;
  let used = false;
  let started = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  const stop = () => {
    clearInterval(timer);
    controller?.abort();
    controller = undefined;
    interval = undefined;
    used = false;
  };
  const restart = () => {
    clearInterval(timer);
    started = Date.now();
    // oxlint-disable-next-line no-use-before-define -- The timer and its task depend on each other.
    timer = setInterval(() => tick(), interval);
  };
  const tick = () => {
    if (
      interval === undefined ||
      host.config.advanced_disable_flags ||
      document.visibilityState === "hidden" ||
      Date.now() - started < wait
    ) {
      return;
    }
    const fixed =
      used || host.config.remote_config_refresh_interval_ms !== undefined;
    wait = fixed ? interval : Math.min(2 * wait, longest);
    used = false;
    reload();
    restart();
  };
  const resume = () => {
    used = true;
    wait = interval ?? 0;
    tick();
  };

  return {
    /** Follow the current options. */
    configure() {
      const given = host.config.remote_config_refresh_interval_ms ?? 300_000;
      const next =
        host.config.advanced_disable_flags || given <= 0 ? undefined : given;
      if (next === interval) {
        return;
      }
      stop();
      if (next === undefined) {
        return;
      }
      interval = next;
      wait = next;
      restart();
      controller = new AbortController();
      const { signal } = controller;
      const onActivity = () => {
        if (!used || wait !== interval) {
          resume();
        }
      };
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "visible") {
            resume();
          }
        },
        { signal }
      );
      for (const type of activity) {
        document.addEventListener(type, onActivity, { capture: true, signal });
      }
    },
    stop,
  };
};
