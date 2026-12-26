import { Kind } from "./codes.js";
import { createTimer, listen } from "./context.js";
import type { Context } from "./context.js";
import { hashText } from "./hash.js";
import { mask } from "./masking.js";
import { isField } from "./nodes.js";
import type { Targets } from "./targets.js";

const inputPause = 750;
const selectionPause = 500;
const secretTypes = new Set([
  "password",
  "secret",
  "pass",
  "social",
  "ssn",
  "code",
  "hidden",
]);
const isToggle = ({ type }: { type: string }) =>
  type === "checkbox" || type === "radio";

interface Selected {
  end: Node | null;
  endOffset: number;
  start: Node | null;
  startOffset: number;
}
const nothing: Selected = {
  end: null,
  endOffset: 0,
  start: null,
  startOffset: 0,
};

/** Record form input, clipboard use, submissions and text selection. */
export const recordFields = (context: Context, targets: Targets) => {
  const { clock, emit, scheduler, settings, signal } = context;
  const inputTimer = createTimer(signal);
  const selectionTimer = createTimer(signal);
  let inputs: {
    target: HTMLInputElement;
    time: number;
    trust: 0 | 1;
    value: string;
  }[] = [];
  let waiting: (() => void)[] = [];
  let selected = nothing;
  let selecting = false;

  const flushInputs = () => {
    const ready = inputs;
    inputs = [];
    for (const { target, time, trust, value } of ready) {
      const { id, privacy } = targets.describe(target, Kind.Input, value);
      const shown = isToggle(target) ? value : mask(value, "input", privacy);
      emit([time, Kind.Input, id, shown, trust]);
    }
  };
  const flush = () => {
    const ready = waiting;
    waiting = [];
    for (const send of ready) {
      send();
    }
  };
  const later = (send: () => void) => {
    waiting.push(send);
    scheduler.soon(flush);
  };
  const flushSelection = () => {
    const { end, endOffset, start, startOffset } = selected;
    const first = targets.describe(start, Kind.Selection).id;
    const last = targets.describe(end, Kind.Selection).id;
    selected = nothing;
    selecting = false;
    emit([clock(), Kind.Selection, first, startOffset, last, endOffset]);
  };
  const select = (root: Document) => {
    const selection = root.getSelection();
    if (!selection) {
      return;
    }
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    if (anchorNode === focusNode && anchorOffset === focusOffset) {
      return;
    }
    if (selecting && selected.start && selected.start !== anchorNode) {
      selectionTimer.clear();
      scheduler.soon(flushSelection);
    }
    selecting = true;
    selected = {
      end: focusNode,
      endOffset: focusOffset,
      start: anchorNode,
      startOffset: anchorOffset,
    };
    selectionTimer.set(selectionPause, () => scheduler.soon(flushSelection));
  };
  const input = (event: Event) => {
    const target = targets.of(event);
    if (!isField(target) || !target.type || !targets.isRecorded(target)) {
      return;
    }
    if (inputs.at(-1)?.target === target) {
      inputs.pop();
    }
    inputs.push({
      target,
      time: clock(event),
      trust: event.isTrusted ? 1 : 0,
      value: isToggle(target) ? String(target.checked) : target.value,
    });
    inputTimer.set(inputPause, () => scheduler.soon(flushInputs));
  };
  const change = (event: Event) => {
    const target = targets.of(event);
    if (!isField(target)) {
      return;
    }
    const time = clock(event);
    const { type, value } = target;
    const checksum =
      settings.fraud && value.length >= 5 && !secretTypes.has(type)
        ? hashText(value, 28)
        : "";
    later(() => {
      const { id, privacy } = targets.describe(target, Kind.Change);
      if (id > 0) {
        emit([
          time,
          Kind.Change,
          id,
          type,
          mask(value, "change", privacy),
          mask(checksum, "checksum", privacy),
        ]);
      }
    });
  };

  return {
    observe(root: Document, until: AbortSignal) {
      const options = { capture: true, until };
      for (const [action, type] of (
        ["cut", "copy", "paste"] as const
      ).entries()) {
        listen(
          context,
          root,
          type,
          (event) => {
            const target = targets.of(event);
            const time = clock(event);
            later(() => {
              const { id } = targets.describe(target, Kind.Clipboard);
              if (id > 0) {
                emit([time, Kind.Clipboard, id, action]);
              }
            });
          },
          options
        );
      }
      listen(context, root, "input", input, options);
      listen(
        context,
        root,
        "keydown",
        ({ key, repeat }) => {
          if (key === "Enter" && !repeat && inputs.length) {
            inputTimer.clear();
            scheduler.soon(flushInputs);
          }
        },
        options
      );
      for (const type of ["selectstart", "selectionchange"] as const) {
        listen(context, root, type, () => select(root), options);
      }
      listen(context, root, "change", change, options);
      listen(
        context,
        root,
        "submit",
        (event) => {
          const target = targets.of(event);
          const time = clock(event);
          later(() => {
            const { id } = targets.describe(target, Kind.Submit);
            if (id > 0) {
              emit([time, Kind.Submit, id]);
            }
          });
        },
        options
      );
    },
  };
};
