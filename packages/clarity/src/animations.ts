import { isText } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

import { Kind, Privacy } from "./codes.js";
import type { PrivacyLevel } from "./codes.js";
import type { Context } from "./context.js";
import { mask } from "./masking.js";
import type { Tree } from "./tree.js";
import { shortId } from "./visitor.js";

const operations = {
  cancel: 3,
  commitStyles: 5,
  finish: 4,
  pause: 2,
  play: 1,
} as const;
type Operation = keyof typeof operations;
const methods: Operation[] = [
  "play",
  "pause",
  "commitStyles",
  "cancel",
  "finish",
];
const limit = 20;

/** Animations can show pictures too, so mask their values like a style. */
const keyframesOf = (effect: KeyframeEffect, level: PrivacyLevel) =>
  JSON.stringify(
    effect
      .getKeyframes()
      .map((frame) =>
        Object.fromEntries(
          Object.entries(frame).map(([name, value]) => [
            name,
            isText(value) ? mask(value, "style", level) : value,
          ])
        )
      )
  );

/** Record animations that scripts start with the Web Animations API. */
export const recordAnimations = (
  { clock, emit, signal }: Context,
  tree: Tree
) => {
  if (!("Animation" in window && "KeyframeEffect" in window)) {
    return;
  }
  const seen = new WeakMap<Animation, { count: number; name: string }>();
  const observe = (animation: Animation, operation: Operation) => {
    const { effect } = animation;
    if (signal.aborted) {
      return;
    }
    if (!(effect instanceof KeyframeEffect) || effect.pseudoElement) {
      return;
    }
    const target = tree.id(effect.target);
    if (target === undefined) {
      return;
    }
    let entry = seen.get(animation);
    if (!entry) {
      entry = { count: 0, name: shortId() };
      seen.set(animation, entry);
      emit([
        clock(),
        Kind.Animation,
        entry.name,
        0,
        keyframesOf(effect, tree.record(target)?.privacy ?? Privacy.TextImage),
        JSON.stringify(effect.getTiming()),
        null,
        target,
      ]);
    }
    if (entry.count < limit) {
      emit([
        clock(),
        Kind.Animation,
        entry.name,
        operations[operation],
        null,
        null,
        null,
        null,
      ]);
    }
    entry.count += 1;
  };
  const restore = methods.map((method) =>
    wrapMethod(
      Animation.prototype,
      method,
      (original) =>
        function control(this: Animation) {
          observe(this, method);
          return original.call(this);
        }
    )
  );
  restore.push(
    wrapMethod(
      Element.prototype,
      "animate",
      (original) =>
        function animate(this: Element, ...args) {
          const animation = original.apply(this, args);
          observe(animation, "play");
          return animation;
        }
    )
  );
  signal.addEventListener("abort", () => {
    for (const undo of restore) {
      undo();
    }
  });
};
