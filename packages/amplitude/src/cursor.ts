import { later } from "@ownside/core/client";

interface CursorOptions {
  /** Changes of direction that count as thrashing. */
  changes: number;
  /** Movements on other pages are left out. */
  isCounted: () => boolean;
  signal: AbortSignal;
  /** The changes must happen within this many milliseconds. */
  threshold: number;
  thrashed: (startTime: number) => void;
}

/** Counts how often the pointer turns along one axis. */
const createAxis = (changes: number, threshold: number) => {
  const times: number[] = [];
  let direction = 0;
  let position: number | undefined;
  let startTime: number | undefined;
  return {
    /** Whether this movement turned around. */
    move(next: number) {
      const way = Math.sign(next - (position ?? next));
      position = next;
      const hasTurned = way !== 0 && direction !== 0 && way !== direction;
      direction = way || direction;
      return hasTurned;
    },
    /** Drop turns that are too old to count. */
    prune() {
      const last = times.at(-1) ?? 0;
      const stale = times.findIndex((time) => last - time < threshold);
      if (stale > 0) {
        startTime = times[stale];
        times.splice(0, stale);
      }
    },
    reset() {
      times.length = 0;
      startTime = undefined;
    },
    get thrashedSince() {
      const [first = 0] = times;
      const isThrashed =
        times.length >= changes && (times.at(-1) ?? 0) - first < threshold;
      return isThrashed ? startTime : undefined;
    },
    turn(now: number) {
      startTime ??= now;
      times.push(now);
      if (times.length > changes) {
        times.shift();
      }
    },
  };
};

/** Notices a pointer that moves back and forth quickly. */
export const observeThrashing = ({
  changes,
  isCounted,
  signal,
  threshold,
  thrashed,
}: CursorOptions) => {
  const horizontal = createAxis(changes, threshold);
  const vertical = createAxis(changes, threshold);
  const axes = [horizontal, vertical];
  let cancel: (() => void) | undefined;
  let startTime: number | undefined;
  const finish = () => {
    if (startTime !== undefined) {
      const time = startTime;
      startTime = undefined;
      cancel?.();
      for (const axis of axes) {
        axis.reset();
      }
      thrashed(time);
    }
  };
  const turned = (axis: typeof horizontal) => {
    cancel?.();
    axis.turn(Date.now());
    const starts = axes.flatMap(({ thrashedSince }) => thrashedSince ?? []);
    if (starts.length > 0) {
      startTime ??= Math.min(...starts);
      cancel = later(signal, threshold, finish);
    } else {
      finish();
    }
    for (const item of axes) {
      item.prune();
    }
  };
  document.addEventListener(
    "mousemove",
    ({ clientX, clientY }) => {
      if (!isCounted()) {
        return;
      }
      if (horizontal.move(clientX)) {
        turned(horizontal);
      }
      if (vertical.move(clientY)) {
        turned(vertical);
      }
    },
    { capture: true, signal }
  );
};
