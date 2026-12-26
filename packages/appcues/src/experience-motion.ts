import { later } from "@ownside/core/client";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { containsDeep, deepFocus, withFilters } from "./experience-find.js";
import { whenRevealed } from "./experience-overlay.js";
import type {
  ActionCallback,
  Trait,
  TraitContext,
} from "./experience-types.js";
import { actionsIn, selectorOf } from "./experience-types.js";
import { parentOf } from "./locate.js";
import { focusOn } from "./nodes.js";

const presets = new Map<string, Keyframe[]>([
  [
    "pulse",
    [
      { transform: "scale3d(1, 1, 1)" },
      { transform: "scale3d(1.05, 1.05, 1.05)" },
      { transform: "scale3d(1, 1, 1)" },
    ],
  ],
  [
    "slide_in_down",
    [
      { transform: "translate3d(0, -100%, 0)", visibility: "visible" },
      { transform: "translate3d(0, 0, 0)" },
    ],
  ],
  [
    "slide_in_up",
    [
      { transform: "translate3d(0, 100%, 0)", visibility: "visible" },
      { transform: "translate3d(0, 0, 0)" },
    ],
  ],
  [
    "slide_out_down",
    [
      { offset: 0, transform: "translate3d(0, 0, 0)" },
      { offset: 0.99, transform: "translate3d(0, 100%, 0)" },
      { offset: 1, visibility: "hidden" },
    ],
  ],
]);
const framesOf = ({ effect, keyframes }: Fields): Keyframe[] | undefined =>
  // SAFETY: The account wrote its key frames for the same browser method.
  presets.get(String(effect)) ??
  (Array.isArray(keyframes) ? (keyframes as Keyframe[]) : undefined);
/** Tell whether an animation ends with the element out of sight. */
const hides = (animation: Fields) => {
  const last = framesOf(animation)?.at(-1);
  return (
    last !== undefined &&
    ((isPresent(last.opacity) && Number(last.opacity) === 0) ||
      last.visibility === "hidden" ||
      last.display === "none")
  );
};
const play = async (target: Element, animation: Fields) => {
  const frames = framesOf(animation);
  if (!frames) {
    return;
  }
  const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const { composite, duration, easing, fill, iterations } = animation;
  const { promise, resolve } = Promise.withResolvers<boolean>();
  try {
    // SAFETY: The members are those of the browser's options, or absent.
    const options = {
      duration: isCalm ? 0 : Number(duration ?? 500),
      easing: textOf(easing) ?? "linear",
      fill: textOf(fill) ?? "none",
      ...(isPresent(iterations) ? { iterations: Number(iterations) } : null),
      ...(composite ? { composite: String(composite) } : null),
    } as KeyframeAnimationOptions;
    target
      .animate(frames, options)
      .addEventListener("finish", () => resolve(true), { once: true });
  } catch {
    // The browser does not accept the account's animation.
    return;
  }
  await promise;
};

/** The buttons that open and close an element. */
const openersOf = (target: Element) => {
  const root = target.getRootNode();
  if (!target.id || !("querySelectorAll" in root)) {
    return [];
  }
  // SAFETY: Only documents and shadow roots pass the test above.
  const buttons = (root as ParentNode).querySelectorAll(
    "[aria-expanded][aria-controls]"
  );
  return [...buttons].filter((item) =>
    (item.getAttribute("aria-controls") ?? "").split(/\s+/u).includes(target.id)
  );
};
const setExpanded = (target: Element, isExpanded: boolean) => {
  for (const opener of openersOf(target)) {
    opener.setAttribute("aria-expanded", String(isExpanded));
  }
};
const latest = new WeakMap<Element, symbol>();
/** Only the last animation of an element may finish its state. */
const claim = (target: Element) => {
  const own = Symbol("animation");
  latest.set(target, own);
  return () => latest.get(target) === own;
};
const origins = new WeakMap<Element, Element>();
const setInert = (target: Element, isInert: boolean) => {
  if ("inert" in target) {
    target.inert = isInert;
  }
};
const leave = (target: Element) => {
  const active = deepFocus();
  if (active && containsDeep(target, active)) {
    const origin = origins.get(target);
    focusOn(
      origin?.isConnected && origin !== document.body
        ? origin
        : openersOf(target)[0]
    );
  }
  origins.delete(target);
  setInert(target, true);
};
const focusable =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const toggleAnimation: ActionCallback = async (config, { querySelector }) => {
  const [target] = querySelector(selectorOf(config.target));
  const [first, second] = listOf(config.animations).map(fieldsOf);
  const group = String(config.toggleGroupId);
  const animation = target?.getAttribute(group) === first?.id ? second : first;
  if (!target || !animation) {
    return;
  }
  const movesFocus = config.autoFocus !== false;
  const isExit = hides(animation);
  claim(target);
  setExpanded(target, !isExit);
  if (!isExit) {
    setInert(target, false);
  }
  const origin = movesFocus ? deepFocus() : null;
  const playing = play(target, animation);
  const { id } = animation;
  if (id) {
    target.setAttribute(group, String(id));
  }
  await playing;
  if (isPresent(id) && target.getAttribute(group) !== id) {
    return;
  }
  if (isExit) {
    if (movesFocus) {
      leave(target);
    } else {
      setInert(target, true);
    }
  } else if (movesFocus) {
    if (origin) {
      origins.set(target, origin);
    }
    focusOn(target.querySelector(focusable) ?? target);
  }
};
const runAnimation: ActionCallback = async (config, context) => {
  const [target] = context.querySelector(selectorOf(config.target));
  if (!target) {
    return;
  }
  const own = isPresent(config.animation)
    ? fieldsOf(config.animation)
    : undefined;
  const group = String(config.toggleGroupId);
  const current = target.getAttribute(group);
  const isGrouped = !config.ignoreToggleGroup;
  if (isGrouped && (!current || current === own?.id)) {
    return;
  }
  const animation = own ?? config;
  const isExit = hides(animation);
  const isLatest = isGrouped ? claim(target) : () => true;
  if (isGrouped) {
    if (!isExit) {
      setInert(target, false);
    }
    setExpanded(target, !isExit);
  }
  await play(target, animation);
  const isCurrent = isLatest();
  if (isGrouped && isExit && isCurrent) {
    leave(target);
  }
  for (const { config: settings, type } of actionsIn(config.onFinish)) {
    void context.getAction(type)?.(settings, context);
  }
  if (isGrouped && isCurrent) {
    target.setAttribute(group, String(own?.id));
  }
};
/** Move a part of the content when it comes, goes or changes. */
export const animate: Trait = ({ addHook, registerAction }, config) => {
  const selector = selectorOf(config.target);
  let hasPlayed = false;
  if (config.phase === "exit") {
    addHook("step.end", async ({ querySelector }) => {
      const [target] = querySelector(selector);
      if (target) {
        await play(target, config);
      }
    });
  } else {
    addHook("step.postrender", ({ querySelector }) => {
      const [target] = hasPlayed ? [] : querySelector(selector);
      if (target) {
        hasPlayed = true;
        whenRevealed(target, () => {
          void play(target, config);
        });
      }
    });
  }
  registerAction("toggle", toggleAnimation);
  registerAction("run", runAnimation);
};

const styleAction = "@appcues/toggle.style";
const hidden = { "pointer-events": "none", visibility: "hidden" };
const moveDelay = 60;
const restyle = (list: Value, { updateStyle }: TraitContext) => {
  for (const { config: settings, type } of actionsIn(list)) {
    if (type === styleAction) {
      updateStyle(String(settings.targetId), fieldsOf(settings.styles));
    }
  }
};
/** Show and hide a part of the content. */
export const toggle: Trait = ({ addHook, registerAction }, config) => {
  const {
    closeOnClickOutside = true,
    closeRadius,
    startHidden = true,
  } = config;
  const id = String(config.targetId);
  const transition = isPresent(config.transition)
    ? fieldsOf(config.transition)
    : undefined;
  let outside: AbortController | undefined;
  let inside: AbortController | undefined;
  let around: AbortController | undefined;
  let frames: HTMLIFrameElement[] = [];
  const cleanUp = () => {
    if (closeOnClickOutside) {
      outside?.abort();
      outside = undefined;
    }
    inside?.abort();
    inside = undefined;
  };
  const targetIn = ({ reportError, step }: TraitContext) => {
    const [found, ...others] = step.querySelector(`#${id}`);
    if (!found) {
      reportError("Element not found");
      return;
    }
    if (others.length > 0) {
      reportError(`More than one element found with id: ${id}`);
      return;
    }
    return found;
  };
  const framesInside = () =>
    frames.flatMap(({ contentDocument }) =>
      contentDocument?.body ? [contentDocument.body] : []
    );

  if (startHidden) {
    addHook("step.begin", ({ updateStyle }) => {
      updateStyle(id, { ...hidden, opacity: "0" });
      frames = [...document.querySelectorAll("iframe")];
    });
  }
  addHook("step.end", () => {
    cleanUp();
    around?.abort();
  });
  addHook("step.error", cleanUp);

  const close: ActionCallback = (settings, context) => {
    if (!targetIn(context)) {
      return;
    }
    if (closeOnClickOutside) {
      outside?.abort();
      outside = undefined;
    }
    context.updateStyle(id, { ...(transition ? null : hidden), opacity: "0" });
    if (transition) {
      later(context.signal, Number(transition.duration) * 1000, () =>
        context.updateStyle(id, hidden)
      );
    }
    around?.abort();
    around = undefined;
    restyle(fieldsOf(settings.on).close, context);
  };
  const closeWhenFar = (
    target: Element,
    settings: Fields,
    context: TraitContext
  ) => {
    around = new AbortController();
    const signal = AbortSignal.any([around.signal, context.signal]);
    const box = target.getBoundingClientRect();
    const limit =
      Math.max(Number(closeRadius), 0) +
      Math.floor(Math.hypot(box.height, box.width) / 4);
    let cancel: (() => void) | undefined;
    const check = (event: MouseEvent) => {
      const { clientX, clientY } = event;
      cancel?.();
      cancel = later(signal, moveDelay, () => {
        const { height, left, top, width } = target.getBoundingClientRect();
        const distance = Math.hypot(
          clientX - (left + width / 2),
          clientY - (top + height / 2)
        );
        if (Math.floor(distance / 2) > limit) {
          void close(settings, context);
        }
      });
    };
    document.addEventListener("mousemove", check, { signal });
    for (const body of framesInside()) {
      body.addEventListener("mousemove", check, { signal });
    }
  };
  const open: ActionCallback = (settings, context) => {
    const target = targetIn(context);
    if (!target) {
      return;
    }
    const { on } = settings;
    context.updateStyle(id, {
      ...(transition
        ? {
            transition: `opacity ${String(transition.duration)}s ${String(transition.easing)}`,
          }
        : null),
      opacity: "1",
      "pointer-events": "auto",
      visibility: "visible",
    });
    restyle(fieldsOf(on).open, context);
    if (closeOnClickOutside && !outside) {
      outside = new AbortController();
      const signal = AbortSignal.any([outside.signal, context.signal]);
      const leaveOn = (event: Event) => {
        const isEscape = "key" in event && event.key === "Escape";
        const isInside = event
          .composedPath()
          .some((item) => item instanceof Node && item.contains(target));
        if (isEscape || !isInside) {
          void close(settings, context);
        }
      };
      const [content] = context.step.querySelector(":first-child");
      for (const place of [document, content, ...framesInside()]) {
        place?.addEventListener("click", leaveOn, { capture: true, signal });
        place?.addEventListener("keydown", leaveOn, { signal });
      }
    }
    if (!inside) {
      inside = new AbortController();
      const signal = AbortSignal.any([inside.signal, context.signal]);
      const leaveBy = (event: Event) => {
        const isOtherKey =
          "key" in event && !["Enter", " "].includes(String(event.key));
        const [pressed] = event.composedPath();
        if (
          !isOtherKey &&
          pressed &&
          "tagName" in pressed &&
          ["a", "button"].includes(String(pressed.tagName).toLowerCase())
        ) {
          void close(settings, context);
        }
      };
      target.addEventListener("click", leaveBy, { capture: true, signal });
      target.addEventListener("keydown", leaveBy, { signal });
    }
    if (closeRadius && !around) {
      closeWhenFar(target, settings, context);
    }
  };
  registerAction("run", (settings, context) => {
    const target = targetIn(context);
    if (target) {
      const isHidden = getComputedStyle(target).visibility === "hidden";
      void (isHidden ? open : close)(settings, context);
    }
  });
  registerAction("open", open);
  registerAction("close", close);
  registerAction("style", ({ styles, targetId }, { updateStyle }) =>
    updateStyle(String(targetId), fieldsOf(styles))
  );
};

const isOutside = (inner: DOMRect, outer?: DOMRect) =>
  outer
    ? inner.top < outer.top ||
      inner.bottom > outer.bottom ||
      inner.left < outer.left ||
      inner.right > outer.right
    : inner.top < 0 ||
      inner.left < 0 ||
      inner.bottom > window.innerHeight ||
      inner.right > window.innerWidth;
const scrolls = (value: string, overflow: string) =>
  [value, overflow].some((item) => item === "auto" || item === "scroll");
/** Tell whether the visitor has to scroll to see all of an element. */
const needsScroll = (target: Element) => {
  if (target.ownerDocument !== document) {
    return true;
  }
  const box = target.getBoundingClientRect();
  if (isOutside(box)) {
    return true;
  }
  let item =
    getComputedStyle(target).position === "fixed" ? null : parentOf(target);
  while (item && item !== document.body && item !== document.documentElement) {
    const { overflow, overflowX, overflowY, position } = getComputedStyle(item);
    const outer = item.getBoundingClientRect();
    const isDown =
      scrolls(overflowY, overflow) && item.scrollHeight > item.clientHeight;
    const isAcross =
      scrolls(overflowX, overflow) && item.scrollWidth > item.clientWidth;
    if (
      (isDown && (box.top < outer.top || box.bottom > outer.bottom)) ||
      (isAcross && (box.left < outer.left || box.right > outer.right))
    ) {
      return true;
    }
    item = position === "fixed" ? null : parentOf(item);
  }
  return false;
};
const scrollLimit = 800;
/** Resolve when an element has kept its place for three frames. */
const whenStill = async (target: Element) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const started = performance.now();
  let known = "";
  let same = 0;
  const look = () => {
    const { bottom, left, right, top } = target.getBoundingClientRect();
    const place = [scrollX, scrollY, top, left, bottom, right].join(",");
    same = place === known ? same + 1 : 0;
    known = place;
    if (same >= 2 || performance.now() - started > scrollLimit) {
      resolve(true);
    } else {
      requestAnimationFrame(look);
    }
  };
  requestAnimationFrame(look);
  await promise;
};
/** Bring an element of the page into view before the step shows. */
export const scrollIntoView: Trait = ({ addHook }) => {
  let isDone = false;
  addHook("step.postrender", async ({ getTraitConfig, querySelector }) => {
    const { behavior, block, inline, target } = getTraitConfig();
    const selector = selectorOf(target);
    const [found] =
      isDone || !selector ? [] : withFilters(querySelector(selector), target);
    if (!found) {
      return;
    }
    isDone = true;
    if (needsScroll(found)) {
      // SAFETY: The account chose these from the browser's own values.
      const options = {
        behavior: behavior ?? "smooth",
        block: block ?? "center",
        inline: inline ?? "nearest",
      } as ScrollIntoViewOptions;
      found.scrollIntoView(options);
      await whenStill(found);
    }
  });
  addHook("step.end", () => {
    isDone = false;
  });
};
