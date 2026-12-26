import { later } from "@ownside/core/client";

import type { Activity } from "./activity.js";
import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";

const second = 1000;
const active = new Set<number>([
  kinds.mouseMove,
  kinds.mousePath,
  kinds.scroll,
  kinds.scrollPath,
  kinds.mouseDown,
  kinds.mouseUp,
  kinds.click,
  kinds.touchStart,
  kinds.touchEnd,
  kinds.touchCancel,
  kinds.touchMove,
  kinds.touchPath,
  kinds.navigate,
  kinds.visualOffset,
  kinds.visualOffsetPath,
]);

export interface HibernationOptions {
  activity: Activity;
  heartbeat: number;
  onHeartbeat: (idle: number) => void;
  /** The visitor left the page open. `late` means that the device slept. */
  onIdle: (late: boolean) => void;
  onReturn: () => void;
  signal: AbortSignal;
  timeout: number;
}

/** Stop recording when nothing happens for a long time, and start again afterwards. */
export class Hibernation {
  readonly #options: HibernationOptions;
  #asleep = false;
  #noted = false;
  #cancelBeat: (() => void) | undefined;
  #cancelCheck: (() => void) | undefined;

  constructor(options: HibernationOptions) {
    this.#options = options;
    this.#restart();
  }

  readonly onEvent = ({ Kind }: RecordedEvent) => {
    if (this.#noted || !active.has(Kind)) {
      return;
    }
    const { activity, onReturn, signal } = this.#options;
    this.#noted = true;
    if (this.#asleep) {
      onReturn();
      return;
    }
    activity.note();
    this.#restart();
    // Once per frame is enough.
    requestAnimationFrame(() => {
      this.#noted = false;
    });
    later(signal, second, () => {
      this.#noted = false;
    });
  };

  /** Timers do not run while the device sleeps, so look again when the page returns. */
  readonly check = () => {
    const { activity, onIdle, timeout } = this.#options;
    if (this.#asleep || activity.idle < timeout) {
      return;
    }
    this.#asleep = true;
    this.#cancelBeat?.();
    this.#cancelCheck?.();
    onIdle(activity.idle > 2 * timeout);
  };

  #restart() {
    const { signal, timeout } = this.#options;
    this.#cancelBeat?.();
    this.#cancelCheck?.();
    this.#beat();
    this.#cancelCheck = later(
      signal,
      timeout + Math.min(timeout / 10, 5 * second),
      this.check
    );
  }

  #beat() {
    const { activity, heartbeat, onHeartbeat, signal, timeout } = this.#options;
    this.#cancelBeat = later(signal, heartbeat, () => {
      if (activity.idle <= timeout) {
        onHeartbeat(activity.idle);
        this.#beat();
      }
    });
  }
}
