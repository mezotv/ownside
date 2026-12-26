import { fieldsOf, isNumber, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { afterCall, afterSet } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";

const feature = 8;
/** What tells how a keyframe is used, and not how the element looks. */
const keyframeSettings = new Set([
  "composite",
  "computedOffset",
  "easing",
  "offset",
]);

const isSupported = ({ Animation, Document, Element }: Scope["view"]) =>
  Animation !== undefined &&
  "effect" in Animation.prototype &&
  "getAnimations" in Document.prototype &&
  "animate" in Element.prototype;

const durationOf = (duration: EffectTiming["duration"]) => {
  // SAFETY: The checks accept any value, and others are written as text.
  const value = duration as Value;
  return isNumber(value) || isText(value) ? value : String(duration ?? 0);
};

const describeTiming = (timing: EffectTiming): Value[] => [
  timing.delay,
  timing.direction,
  timing.duration === undefined ? 0 : durationOf(timing.duration),
  timing.easing,
  timing.endDelay,
  timing.fill,
  timing.iterationStart,
  String(timing.iterations),
];

const describeKeyframes = (effect: KeyframeEffect): Value =>
  effect
    .getKeyframes()
    .map(({ composite, easing, offset, ...rest }) => [
      Object.entries(rest).filter(([name]) => !keyframeSettings.has(name)),
      composite,
      easing,
      offset,
    ]);

/** Pages can pass one record for all keyframes, or a list of them. */
const describeGiven = (keyframes: Value): Value =>
  (Array.isArray(keyframes) ? keyframes : [keyframes]).map((keyframe) => [
    Object.entries(fieldsOf(keyframe)),
    null,
    null,
    null,
  ]);

const milliseconds = (time: CSSNumberish | null): Value =>
  // SAFETY: Browsers give a number for the timeline of a document, or an object with a unit.
  isNumber(time as Value)
    ? (time as number)
    : ((time as CSSNumericValue | null)?.to("ms").value ?? null);

/** Style sheets describe their animations and transitions themselves. */
const isFromStyle = (animation: Animation) =>
  "animationName" in animation || "transitionProperty" in animation;

/** Record animations that scripts start, because no style sheet describes them. */
export const watchAnimations: CreateWatcher = (scope) => {
  const { listen, page, record, tree, view } = scope;
  if (!page.settings.flags.CaptureAnimations) {
    return;
  }
  const supported = isSupported(view);
  record(kinds.features, [feature, supported]);
  if (!supported) {
    return;
  }
  const { Animation, Element, KeyframeEffect } = view;
  const ids = new WeakMap<Animation | AnimationEffect, number>();
  const targets = new WeakMap<KeyframeEffect, Set<number>>();
  const roots = new Set<Document | ShadowRoot>();
  let next = 1;
  let planned = false;
  const identify = (item: Animation | AnimationEffect) => {
    const id = next;
    next += 1;
    ids.set(item, id);
    return id;
  };
  const retarget = (effect: KeyframeEffect, target: number) => {
    const id = ids.get(effect);
    if (id) {
      record(kinds.effectProperty, [id, ["target", target]]);
    }
  };
  const describeEffect = (effect: KeyframeEffect, target: number) => {
    const known = targets.get(effect);
    if (!known) {
      targets.set(effect, new Set([target]));
      record(kinds.animationEffect, [
        identify(effect),
        target,
        describeKeyframes(effect),
        [
          ...describeTiming(effect.getTiming()),
          effect.composite ?? "replace",
          effect.iterationComposite ?? "replace",
        ],
      ]);
    } else if (!known.has(target)) {
      known.add(target);
      retarget(effect, target);
    }
  };
  const call = (id: number, method: string) =>
    record(kinds.animationCall, [id, [method, []]]);

  const describeState = (animation: Animation, id: number) => {
    const { currentTime, playState } = animation;
    if (playState === "finished") {
      call(id, "finish");
    } else if (playState !== "idle") {
      record(kinds.animationProperty, [
        id,
        ["currentTime", milliseconds(currentTime)],
      ]);
      call(id, playState === "paused" ? "pause" : "play");
    }
  };
  const describe = (animation: Animation) => {
    const { effect, timeline } = animation;
    if (
      !(effect instanceof KeyframeEffect) ||
      !tree.openId(effect.target) ||
      timeline !== view.document.timeline ||
      isFromStyle(animation)
    ) {
      return;
    }
    describeEffect(effect, tree.openId(effect.target));
    if (ids.has(animation)) {
      return;
    }
    const id = identify(animation);
    record(kinds.animation, [id, 0, ids.get(effect), null]);
    describeState(animation, id);
    listen(animation, ["cancel"], () => call(id, "cancel"));
    listen(animation, ["finish"], () => call(id, "finish"));
  };

  afterCall(scope, Element.prototype, "animate", (_element, _args, result) =>
    describe(result)
  );
  for (const method of ["play", "pause", "cancel", "finish"] as const) {
    afterCall(scope, Animation.prototype, method, (animation) => {
      const id = ids.get(animation);
      if (id) {
        call(id, method);
      }
    });
  }
  const watchEffect = (
    method: "setKeyframes" | "updateTiming",
    describeCall: (argument: Value) => Value
  ) =>
    afterCall(scope, KeyframeEffect.prototype, method, (effect, [argument]) => {
      const id = ids.get(effect);
      if (id) {
        // SAFETY: Timings and keyframes are records of texts and numbers.
        const value = describeCall(argument as Value);
        record(kinds.effectCall, [id, [method, [value]]]);
      }
    });
  watchEffect("updateTiming", (timing) =>
    // SAFETY: The browser accepted these fields.
    describeTiming(fieldsOf(timing) as EffectTiming)
  );
  watchEffect("setKeyframes", describeGiven);
  afterSet(scope, KeyframeEffect.prototype, "target", (effect, target) =>
    retarget(effect, tree.id(target))
  );

  /** New elements can already move when they are recorded. */
  const describeAll = () => {
    planned = false;
    for (const root of roots) {
      for (const animation of root.getAnimations()) {
        describe(animation);
      }
    }
  };
  return {
    onAdd({ node }) {
      if (node.nodeType === 9 || node.nodeType === 11) {
        // SAFETY: The tree only records documents and shadow roots of these types.
        roots.add(node as Document | ShadowRoot);
      }
      if (!planned) {
        planned = true;
        page.measure.add(describeAll);
      }
    },
    onRemove({ node }) {
      // SAFETY: Other nodes are not in the set.
      roots.delete(node as Document | ShadowRoot);
    },
  };
};
