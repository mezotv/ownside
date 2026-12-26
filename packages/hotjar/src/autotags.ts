import { every, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import type { Tag } from "./events.js";
import { pageOffset, targetOf } from "./interactions.js";
import { shortSelector } from "./selector.js";
import type { Signals } from "./signals.js";

const rageClicks = 6;
const rageTime = 600;
const rageDistance = 200;
const formInterval = 2000;

export type TagPlace = Partial<
  Pick<Tag, "offset_x" | "offset_y" | "page_x" | "page_y" | "selector">
>;
export type AddAutotags = (names: string[], place?: TagPlace) => void;

/** Six quick clicks on one point show that something does not respond. */
const watchRageClicks = (signal: AbortSignal, add: AddAutotags) => {
  let count = 0;
  let last: MouseEvent | undefined;
  let cancel: (() => void) | undefined;
  const reset = () => {
    count = 0;
    last = undefined;
  };
  const onPress = (event: MouseEvent) => {
    const { clientHeight, clientWidth } = document.documentElement;
    const { clientX, clientY, pageX, pageY } = event;
    const onScrollbar = clientX > clientWidth || clientY > clientHeight;
    const elsewhere =
      last &&
      ((last.pageX && last.pageX !== pageX) ||
        (last.pageY && last.pageY !== pageY));
    if (onScrollbar || elsewhere) {
      return;
    }
    count += 1;
    cancel?.();
    cancel = later(signal, rageTime, reset);
    // Hotjar measures the first click from the corner of the window.
    const distance = Math.hypot(
      clientX - (last?.clientX ?? 0),
      clientY - (last?.clientY ?? 0)
    );
    if (distance > rageDistance) {
      reset();
    }
    last = event;
    const target = targetOf(event);
    if (count === rageClicks && target) {
      const offset = pageOffset(target);
      add(["rageclick"], {
        offset_x: pageX - offset.left,
        offset_y: pageY - offset.top,
        page_x: pageX,
        page_y: pageY,
        selector: shortSelector(target),
      });
    }
  };
  document.addEventListener("mousedown", onPress, { signal });
};

const watchForms = (signal: AbortSignal, add: AddAutotags) => {
  const known = new WeakSet<HTMLFormElement>();
  every(signal, formInterval, () => {
    for (const form of document.forms) {
      if (!known.has(form)) {
        known.add(form);
        form.addEventListener(
          "submit",
          () => add(["formsubmit"], { selector: shortSelector(form) }),
          { signal }
        );
        form.addEventListener(
          "change",
          () => add(["forminteract"], { selector: shortSelector(form) }),
          { once: true, signal }
        );
      }
    }
  });
};

type Part = readonly [letter: string, field: string];
/** Every line gives one tag. Each part adds a field of the signal to its name. */
const signalTags = new Map<string, readonly (readonly Part[])[]>([
  ["poll.show", [[], [["id", "id"]]]],
  [
    "poll.send",
    [
      [],
      [
        ["id", "id"],
        ["r_id", "response_id"],
      ],
    ],
  ],
  [
    "poll.question",
    [
      [["t", "type"]],
      [
        ["t", "type"],
        ["a", "answer"],
      ],
      [
        ["t", "type"],
        ["id", "id"],
      ],
      [
        ["qid", "questionUuid"],
        ["id", "id"],
      ],
      [
        ["a", "answer"],
        ["qid", "questionUuid"],
        ["id", "id"],
      ],
      [
        ["t", "type"],
        ["a", "answer"],
        ["id", "id"],
      ],
    ],
  ],
  ["survey.show", [[], [["id", "id"]]]],
  ["survey.open", [[], [["id", "id"]]]],
  ...["exp.opt", "exp.ub", "exp.abt"].map((name): [string, Part[][]] => [
    name,
    [
      [["e", "experimentId"]],
      [
        ["e", "experimentId"],
        ["v", "variantId"],
      ],
    ],
  ]),
  [
    "int.ga",
    [
      [["a", "action"]],
      [
        ["a", "action"],
        ["c", "category"],
      ],
      [
        ["a", "action"],
        ["c", "category"],
        ["l", "label"],
      ],
      [
        ["a", "action"],
        ["c", "category"],
        ["l", "label"],
        ["v", "value"],
      ],
    ],
  ],
  ["int.mp", [[["event", "event"]]]],
  ["int.hubspot", [[["utk", "utk"]]]],
]);
const questionTypes = new Map([
  ["multiple-close-ended", "multiClose"],
  ["net-promoter-score", "nps"],
  ["rating-scale-5", "rating5"],
  ["rating-scale-7", "rating7"],
  ["single-close-ended", "singleClose"],
  ["single-open-ended-multiple-line", "singleOpenMulti"],
  ["single-open-ended-single-line", "singleOpenSingle"],
]);

const shorten = (signal: string, field: string, value: string) => {
  if (signal.startsWith("poll.")) {
    return field === "type" ? (questionTypes.get(value) ?? value) : value;
  }
  if (signal.startsWith("exp.")) {
    return value
      .replace(".e:", ".E:")
      .replace(".v:", ".V:")
      .replace(".c:", ".C:");
  }
  return signal === "int.ga" || signal === "int.mp"
    ? value.replaceAll(/[.:]/gu, "_")
    : value;
};
export const nameTags = (signal: string, detail: Fields) => {
  const prefix = signal === "poll.question" ? "poll.q" : signal;
  return (signalTags.get(signal) ?? []).map((parts) =>
    [
      prefix,
      ...parts.map(([letter, field]) => {
        const value = textOf(detail[field]) ?? String(detail[field] ?? "");
        return `${letter}:${shorten(signal, field, value)}`;
      }),
    ].join(".")
  );
};

/** Tag a recording with what Hotjar notices by itself. */
export const watchAutotags = (
  signal: AbortSignal,
  signals: Signals,
  add: AddAutotags
) => {
  watchRageClicks(signal, add);
  watchForms(signal, add);
  if (new URLSearchParams(location.search).get("hjAutogeneratedRecording")) {
    add(["autogenerated"]);
  }
  for (const name of signalTags.keys()) {
    const stop = signals.listen(name, (detail) => add(nameTags(name, detail)));
    signal.addEventListener("abort", stop, { once: true });
  }
};
