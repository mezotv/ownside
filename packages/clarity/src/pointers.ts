import { Kind } from "./codes.js";
import { createTimer, listen } from "./context.js";
import type { Context } from "./context.js";
import { frameOf, isDocument } from "./nodes.js";
import { pagePoint } from "./targets.js";
import type { Targets } from "./targets.js";

interface Sample {
  extra: (number | string)[];
  kind: number;
  pointer: number | undefined;
  primary: boolean | undefined;
  target: Node;
  time: number;
  x: number;
  y: number;
}

const pause = 500;
const pointerKinds = new Map([
  ["mouse", 1],
  ["touch", 2],
  ["pen", 3],
]);
const mouseEvents = [
  ["mousedown", Kind.MouseDown],
  ["mouseup", Kind.MouseUp],
  ["mousemove", Kind.MouseMove],
  ["wheel", Kind.Wheel],
  ["dblclick", Kind.DoubleClick],
] as const;
const touchEvents = [
  ["touchstart", Kind.TouchStart],
  ["touchend", Kind.TouchEnd],
  ["touchmove", Kind.TouchMove],
  ["touchcancel", Kind.TouchCancel],
] as const;
const continuous = new Set<number>([
  Kind.MouseMove,
  Kind.TouchMove,
  Kind.Wheel,
]);

const isClose = (first: Sample, last: Sample) =>
  first.kind === last.kind &&
  first.target === last.target &&
  Math.hypot(first.x - last.x, first.y - last.y) < 20 &&
  last.time - first.time < 25 &&
  (last.pointer === undefined || first.pointer === last.pointer);

/** Record mouse, wheel, touch and pen input. Moves are sampled and sent in groups. */
export const recordPointers = (context: Context, targets: Targets) => {
  const { baseline, clock, emit, scheduler, settings, signal } = context;
  const timer = createTimer(signal);
  const touches = new Set<number>();
  let samples: Sample[] = [];
  let primary: number | undefined;

  const flush = () => {
    const ready = samples;
    samples = [];
    for (const sample of ready) {
      const {
        extra,
        kind,
        pointer,
        primary: main,
        target,
        time,
        x,
        y,
      } = sample;
      const { id } = targets.describe(target, kind);
      if (id > 0) {
        emit([
          time,
          kind,
          id,
          x,
          y,
          pointer ?? "",
          String(main ?? true),
          ...extra,
        ]);
        if (kind !== Kind.Pointer && main !== false) {
          baseline.update(kind, x, y, time);
        }
      }
    }
  };
  const add = (sample: Sample) => {
    if (!continuous.has(sample.kind)) {
      samples.push(sample);
      scheduler.soon(flush);
      return;
    }
    const earlier = samples.at(-2);
    if (earlier && isClose(earlier, sample)) {
      samples.pop();
    }
    samples.push(sample);
    timer.set(pause, () => scheduler.soon(flush));
  };
  const handleTouch = (
    event: TouchEvent,
    kind: number,
    root: Document | ShadowRoot
  ) => {
    const frame = isDocument(root) ? frameOf(root) : undefined;
    const page = isDocument(root)
      ? root.documentElement
      : document.documentElement;
    const time = clock(event);
    for (const touch of event.changedTouches) {
      const pointer = touch.identifier;
      if (kind === Kind.TouchStart) {
        primary = touches.size ? primary : pointer;
        touches.add(pointer);
      } else if (kind !== Kind.TouchMove) {
        touches.delete(pointer);
      }
      const x = Math.round(touch.clientX + page.scrollLeft);
      const y = Math.round(touch.clientY + page.scrollTop);
      add({
        extra: [],
        kind,
        pointer,
        primary: primary === pointer,
        target: targets.of(event),
        time,
        x: x + Math.round(frame?.offsetLeft ?? 0),
        y: y + Math.round(frame?.offsetTop ?? 0),
      });
      if (
        primary === pointer &&
        (kind === Kind.TouchEnd || kind === Kind.TouchCancel)
      ) {
        primary = undefined;
      }
    }
  };

  return {
    /** Send moves that are still waiting for the visitor to pause. */
    flush() {
      timer.clear();
      flush();
    },
    observe(root: Document, until: AbortSignal) {
      const options = { capture: true, until };
      for (const [type, kind] of mouseEvents) {
        listen(
          context,
          root,
          type,
          (event) =>
            add({
              ...pagePoint(event, root),
              extra: [],
              kind,
              pointer: undefined,
              primary: undefined,
              target: targets.of(event),
              time: clock(event),
            }),
          options
        );
      }
      if (settings.diagnostics) {
        listen(
          context,
          root,
          "pointerdown",
          (event) =>
            add({
              ...pagePoint(event, root),
              extra: [
                pointerKinds.get(event.pointerType) ?? 0,
                event.pressure,
                event.width,
                event.height,
              ],
              kind: Kind.Pointer,
              pointer: event.pointerId,
              primary: event.isPrimary,
              target: targets.of(event),
              time: clock(event),
            }),
          options
        );
      }
      for (const [type, kind] of touchEvents) {
        listen(
          context,
          root,
          type,
          (event) => handleTouch(event, kind, root),
          options
        );
      }
    },
  };
};
