import type { Wire } from "./wire.js";

const minute = 60_000;
const timing = {
  heartbeat: 4 * minute,
  idle: 90_000,
  noAttention: 10 * minute,
  noInput: 60 * minute,
};
const inputs = ["click", "touchstart", "keydown"] as const;
const attention = ["mousemove", "focus", "blur"] as const;

/** Report that the visitor is there, and rest when nobody uses the page. */
export const createActivity = (
  wire: Wire,
  { pause, resume }: { pause: () => void; resume: () => void }
) => {
  const { scope, socket } = wire;
  let lastInput = Date.now();
  let lastSeen = lastInput;
  let lastSent = lastInput;
  let paused = false;
  const send = () => {
    lastSent = Date.now();
    if (socket.connected) {
      socket.emit("session:heartbeat", {
        availability: { time: { for: 300_000 }, type: "online" },
        last_active: lastSeen,
      });
    }
  };
  const seen = (input: boolean) => {
    const now = Date.now();
    const away = now - lastSeen >= timing.idle;
    lastSeen = now;
    if (input) {
      lastInput = now;
    }
    if (paused) {
      paused = false;
      resume();
    } else if (away) {
      send();
    }
  };
  for (const name of inputs) {
    scope.listen(document, name, () => seen(true), {
      capture: true,
      passive: true,
    });
  }
  for (const name of attention) {
    scope.listen(window, name, () => seen(false), { passive: true });
  }
  const visibility = () => seen(false);
  document.addEventListener("visibilitychange", visibility);
  scope.add(() => document.removeEventListener("visibilitychange", visibility));
  scope.interval(() => {
    const now = Date.now();
    if (
      !paused &&
      (now - lastSeen >= timing.noAttention ||
        now - lastInput >= timing.noInput)
    ) {
      paused = true;
      pause();
    } else if (!paused && now - lastSent >= timing.heartbeat) {
      send();
    }
  }, 30_000);
  let cancelSoon: (() => void) | undefined;
  return {
    get paused() {
      return paused;
    },
    /** A visitor who just became reachable shows up in the inbox sooner. */
    soon() {
      cancelSoon?.();
      cancelSoon = scope.timeout(() => {
        cancelSoon = undefined;
        send();
      }, 5000);
    },
  };
};

export type Activity = ReturnType<typeof createActivity>;
