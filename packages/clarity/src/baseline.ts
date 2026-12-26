import type { Clock } from "./clock.js";
import { Kind } from "./codes.js";
import type { Entry } from "./codes.js";

type Reading = number | undefined;
interface Point {
  time: Reading;
  x: Reading;
  y: Reading;
}
const nowhere = (): Point => ({ time: undefined, x: undefined, y: undefined });

/**
 * The latest page, scroll and pointer state. Each upload repeats the state at the
 * end of the previous one, so a player can start from any upload.
 */
export const createBaseline = () => {
  const state = {
    activityTime: 0,
    docHeight: 0,
    docWidth: 0,
    down: nowhere(),
    move: nowhere(),
    pointer: { ...nowhere(), x: 0, y: 0 },
    previous: nowhere(),
    screenHeight: 0,
    screenWidth: 0,
    scroll: { time: 0, x: 0, y: 0 },
    up: nowhere(),
    visible: 1,
  };
  let changed = false;
  let modules: readonly number[] | null = null;
  let saved: Entry | undefined;

  const save = (clock: Clock) => {
    if (changed) {
      saved = [
        clock(),
        Kind.Baseline,
        state.visible,
        state.docWidth,
        state.docHeight,
        state.screenWidth,
        state.screenHeight,
        state.scroll.x,
        state.scroll.y,
        state.pointer.x,
        state.pointer.y,
        state.activityTime,
        state.scroll.time,
        state.pointer.time,
        ...[state.move, state.down, state.up, state.previous].flatMap(
          ({ time, x, y }) => [x, y, time]
        ),
        modules,
      ];
    }
  };
  return {
    active(time: number) {
      state.activityTime = time;
    },
    /** Begin a run. The state of the previous run stays available. */
    begin() {
      changed = false;
    },
    /** List the add-ons that run. */
    modules(ids: readonly number[]) {
      changed = true;
      modules = ids;
    },
    save,
    /** Return the previous state and store the current one. */
    take(clock: Clock) {
      if (!changed) {
        return;
      }
      const entry = saved;
      save(clock);
      return entry;
    },
    update(kind: number, x: number, y: number, time: number) {
      changed = true;
      switch (kind) {
        case Kind.Page: {
          state.docWidth = x;
          state.docHeight = y;
          return;
        }
        case Kind.Resize: {
          state.screenWidth = x;
          state.screenHeight = y;
          return;
        }
        case Kind.Scroll: {
          state.scroll = { time, x, y };
          return;
        }
        case Kind.MouseMove: {
          state.move = { time, x, y };
          break;
        }
        case Kind.MouseDown: {
          state.down = { time, x, y };
          break;
        }
        case Kind.MouseUp: {
          state.up = { time, x, y };
          break;
        }
        default:
      }
      state.previous = state.pointer;
      state.pointer = { time, x, y };
    },
    visible(visible: 0 | 1, time: number) {
      changed = true;
      state.visible = visible;
      if (!visible) {
        state.activityTime = time;
      }
    },
  };
};
export type Baseline = ReturnType<typeof createBaseline>;
