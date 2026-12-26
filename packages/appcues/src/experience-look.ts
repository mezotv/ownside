import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  containerTag,
  isOwnContent,
  stopwatch,
  targetId,
  whenInserted,
  whenRemoved,
  withFilters,
} from "./experience-find.js";
import type { HookCallback, Trait, TraitContext } from "./experience-types.js";
import { selectorOf } from "./experience-types.js";

const across = (position: string, offset: number, unit: string): Fields => {
  if (position === "left") {
    return {
      left: 0,
      right: "unset",
      transform: `translateX(${offset}${unit})`,
    };
  }
  return position === "center"
    ? {
        left: "50%",
        right: "unset",
        transform: `translateX(calc(-50% + ${offset}${unit}))`,
      }
    : { left: "unset", right: 0, transform: `translateX(-${offset}${unit})` };
};
const down = (position: string, offset: number, unit: string): Fields => {
  if (position === "top") {
    return {
      bottom: "unset",
      top: 0,
      transform: `translateY(${offset}${unit})`,
    };
  }
  return position === "center"
    ? {
        bottom: "unset",
        top: "50%",
        transform: `translateY(calc(-50% + ${offset}${unit}))`,
      }
    : { bottom: 0, top: "unset", transform: `translateY(-${offset}${unit})` };
};
/** Put a part of the content, or all of it, at a place in the window. */
export const floating: Trait = ({ addHook }) => {
  addHook("step.begin", ({ getTraitConfig, updateRootStyle, updateStyle }) => {
    const config = getTraitConfig();
    const unit = config.placementUnit === "percentage" ? "%" : "px";
    const horizontal = across(
      textOf(config.xPosition) ?? "left",
      Number(config.xOffset ?? 0),
      unit
    );
    const vertical = down(
      textOf(config.yPosition) ?? "top",
      Number(config.yOffset ?? 0),
      unit
    );
    const styles = Object.fromEntries(
      Object.entries({ ...horizontal, ...vertical }).filter(
        ([, value]) => config.unsetOppositeDirection || value !== "unset"
      )
    );
    const placed = {
      position: textOf(config.strategy) ?? "fixed",
      ...styles,
      transform: `${String(horizontal.transform)} ${String(vertical.transform)}`,
      ...(config.clearTransition ? { transition: "none" } : null),
    };
    if (config.applyToRoot) {
      updateRootStyle(placed, { forceUpdate: true });
    } else {
      updateStyle(selectorOf(config.target), placed);
    }
  });
};

const cleared = "data-appcues-replaced";
const inlineMark = "data-appcues-inline";
const kept = [`[${inlineMark}]`, containerTag, `${containerTag}-builder`];
const clearedRules = `
[${cleared}] > ${kept.map((item) => `:not(${item})`).join("")} { display: none !important; }
[${cleared}="text"] { font-size: 0 !important; line-height: 0 !important; visibility: hidden !important; }
${kept.map((item) => `[${cleared}] > ${item}`).join(", ")} { visibility: visible; }`;
const holders = new WeakMap<Element, number>();
const hasOwnText = (target: Element) =>
  [...target.childNodes].some(
    ({ nodeType, nodeValue }) =>
      nodeType === Node.TEXT_NODE && Boolean(nodeValue?.trim())
  );
/** Hide what an element holds, and get a function that shows it again. */
const hideContent = (target: Element) => {
  const sheet = target.ownerDocument.createElement("style");
  sheet.textContent = clearedRules;
  const root = target.getRootNode();
  const parent = root instanceof ShadowRoot ? root : target.ownerDocument.head;
  parent.append(sheet);
  holders.set(target, (holders.get(target) ?? 0) + 1);
  target.setAttribute(cleared, hasOwnText(target) ? "text" : "");
  return () => {
    const left = (holders.get(target) ?? 1) - 1;
    holders.set(target, left);
    if (left === 0) {
      target.removeAttribute(cleared);
    }
    sheet.remove();
  };
};

const spots = new Map<string, InsertPosition>([
  ["inner-left", "afterbegin"],
  ["inner-right", "beforeend"],
  ["left", "beforebegin"],
  ["right", "afterend"],
]);
const topLayer = 9999;
const inlineStyles = (config: Fields, target: Element): Fields => {
  const placement = textOf(config.placement) ?? "right";
  const vertical = textOf(config.verticalAlignment) ?? "bottom";
  const [offsetX, offsetY] = [
    Number(config.xOffset ?? 0),
    Number(config.yOffset ?? 0),
  ];
  const { height, width } = target.getBoundingClientRect();
  const isShare = config.distanceUnit === "%";
  const left = `${isShare ? (width * offsetX) / 100 : offsetX}px`;
  const top = `${isShare ? (height * offsetY) / 100 : offsetY}px`;
  const isLeft = placement.includes("left");
  return {
    display: textOf(config.rootDisplay) ?? "inline-block",
    verticalAlign: vertical,
    ...(config.allowOverlap
      ? { position: "absolute", transform: `translate(${left}, ${top})` }
      : {
          [`margin-${isLeft ? "right" : "left"}`]: left,
          [`margin-${vertical}`]: top,
        }),
    ...(config.sticky
      ? {
          [isLeft ? "top" : "bottom"]: 0,
          position: "sticky",
          zIndex: topLayer,
        }
      : null),
  };
};
const finder =
  ({ querySelector }: TraitContext, target: Fields) =>
  () =>
    withFilters(querySelector(selectorOf(target)), target);
/** Put the content inside or beside an element of the page. */
export const inline: Trait = ({ addHook }) => {
  const watch = stopwatch();
  let attempt = new AbortController();
  let errorId: string | undefined;
  let place: Element | undefined;
  let showAgain: (() => void) | undefined;
  const restart = () => {
    attempt.abort();
    attempt = new AbortController();
  };
  const restore = () => {
    showAgain?.();
    showAgain = undefined;
  };

  addHook("step.begin", (context) => {
    const config = context.getTraitConfig();
    const target = fieldsOf(config.target);
    const { selector } = target;
    const placement = textOf(config.placement) ?? "right";
    const id = targetId(target);
    const find = finder(context, target);
    watch.start();
    errorId = undefined;
    restart();
    const report = (message: string, reason: string) => {
      errorId = context.reportError(message, {
        reason,
        selector,
        targetId: id,
      });
    };
    const [found, ...others] = find();
    if (!found || others.length > 0) {
      report(
        found
          ? `Found ${others.length + 1} elements for selector ${String(selector)}.`
          : `Could not find element for selector ${String(selector)}.`,
        found ? "target_duplicated" : "target_not_found"
      );
      return;
    }
    place?.remove();
    restore();
    if (config.clearContainer && placement.includes("inner")) {
      if (
        config.clearContainer === "hide" ||
        config.clearContainer === "restore"
      ) {
        showAgain = hideContent(found);
      } else {
        found.replaceChildren();
      }
    }
    const spot = document.createElement("div");
    spot.setAttribute(inlineMark, "");
    const position = spots.get(placement) ?? "afterend";
    if (!found.insertAdjacentElement(position, spot)) {
      errorId = context.reportError(
        `can't insert inline container on the ${placement}`
      );
      return;
    }
    place = spot;
    context.step.setStepContainerTarget(spot);
    context.updateRootStyle(inlineStyles(config, found));
    whenRemoved(attempt.signal, find, () => {
      watch.start();
      report(`Target got removed => ${String(selector)}`, "target_not_found");
    });
    const time = watch.take();
    if (!isOwnContent(found)) {
      context.step.targetResolved({
        confidence: 1,
        status: "healthy",
        strategy: "selector",
        targetId: id,
        ...time,
      });
    }
  });
  addHook("step.error", (context) => {
    if (errorId === undefined) {
      return;
    }
    const known = errorId;
    restart();
    whenInserted(
      attempt.signal,
      finder(context, fieldsOf(context.getTraitConfig().target)),
      () => context.step.recover({ errorId: known })
    );
  });
  addHook("step.end", () => {
    restart();
    place?.remove();
    place = undefined;
  });
  addHook("experience.end", restore);
};

/** Show all steps at once. */
export const persistent: Trait = ({ addHook }) => {
  addHook("experience.begin", ({ steps }) => {
    for (const step of steps) {
      step.start();
    }
  });
};

const styleRoot: HookCallback = ({ getTraitConfig, updateRootStyle }) => {
  const { forceUpdate, ...styles } = getTraitConfig();
  updateRootStyle(styles, { forceUpdate: Boolean(forceUpdate) });
};
export const rootStyle: Trait = ({ addHook }) => {
  addHook("step.begin", styleRoot);
  addHook("step.container_change", styleRoot);
};
const styleExperience: HookCallback = ({ getTraitConfig, updateRootStyle }) =>
  updateRootStyle(getTraitConfig(), { forceUpdate: true });
export const experienceStyle: Trait = ({ addHook }) => {
  addHook("step.begin", styleExperience);
  addHook("step.container_change", styleExperience);
  addHook("step.end", ({ getTraitConfig, updateRootStyle }) =>
    updateRootStyle(
      Object.fromEntries(
        Object.keys(getTraitConfig()).map((name) => [name, null])
      ),
      { forceUpdate: true }
    )
  );
};
/** Add the CSS that came with the experience. */
export const experienceTheme: Trait = ({ addHook }) => {
  let sheet: HTMLStyleElement | undefined;
  const apply: HookCallback = ({
    getContainer,
    getExperienceId,
    getTraitConfig,
  }) => {
    const css = textOf(getTraitConfig().css);
    const root = getContainer();
    if (!css || !root || sheet?.parentNode === root) {
      return;
    }
    if (!sheet) {
      sheet = document.createElement("style");
      sheet.id = `appcues-experience-style-${getExperienceId()}`;
      sheet.textContent = css;
    }
    root.prepend(sheet);
  };
  addHook("step.begin", apply);
  addHook("step.container_change", apply);
  addHook("experience.end", () => sheet?.remove());
};

const rightToLeft =
  /^(?:Adlm|Arab|Aran|Hebr|Mand|Mend|Nkoo|Rohg|Samr|Syrc|Thaa|Yezi)$/u;
const directionOf = (language: string) => {
  try {
    const { script } = new Intl.Locale(language).maximize();
    return rightToLeft.test(script ?? "") ? "rtl" : "ltr";
  } catch {
    // The language is not a known tag.
    return "ltr";
  }
};
const setDirection: HookCallback = ({ getTraitConfig, updateRootStyle }) => {
  const { currentLanguage, forceDirection } = getTraitConfig();
  const language =
    textOf(currentLanguage) ?? navigator.languages[0] ?? navigator.language;
  updateRootStyle(
    { direction: textOf(forceDirection) ?? directionOf(language) },
    { forceUpdate: true }
  );
};
/** Follow the writing direction of the language. */
export const contentDirection: Trait = ({ addHook }) => {
  addHook("step.begin", setDirection);
  addHook("step.container_change", setDirection);
};
