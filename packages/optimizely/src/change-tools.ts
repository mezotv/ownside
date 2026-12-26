import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Change } from "./project.js";
import { createRate, roundLimit } from "./rate.js";
import type { ActionItem } from "./records.js";
import type { Runtime } from "./runtime.js";

/** Elements carry this attribute, so that no change applies to them twice. */
export const markerOf = ({ id }: Change) => `data-optly-${id}`;
export const markedBy = (change: Change) =>
  document.querySelectorAll(`[${markerOf(change)}]`);

export interface ChangeContext {
  action: ActionItem;
  runtime: Runtime;
  startTime: number;
}
/** Stop a change that the page undoes again and again. */
export const limitRate = (
  { action, runtime }: ChangeContext,
  change: Change,
  cancel: () => void
) => {
  const { events, log, signal, usage } = runtime;
  usage.raise("numOverheatedChanges", 0);
  return createRate(
    signal,
    (rounds) => usage.raise("changeMacrotaskRate", rounds),
    () => {
      log.warn("A change has overheated and will not apply again", change.id);
      cancel();
      usage.overheated();
      const error = new Error(`Change ${change.id} has overheated`);
      error.name = "ChangeOverheatError";
      events.fail(error, {
        changeId: change.id,
        changeType: change.type,
        experimentId: action.experimentId,
        layerId: action.layerId,
        maxMacroTasksInMovingWindow: roundLimit,
        movingWindowMilliseconds: 1000,
        variationId: action.variationId,
      });
    }
  );
};

const nothing = () => {
  // The page has painted already, or cannot hide the element.
};
let sheet: CSSStyleSheet | undefined;
/** Hide an element before the first paint, so that its old text never shows. */
export const hideUntilChanged = (change: Change) => {
  if (
    !document.adoptedStyleSheets ||
    performance.getEntriesByType("paint").length
  ) {
    return nothing;
  }
  try {
    if (!sheet || !document.adoptedStyleSheets.includes(sheet)) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    const current = sheet;
    const index = current.insertRule(
      `:is(${change.selector}):not([${markerOf(change)}]){visibility:hidden!important}`,
      current.cssRules.length
    );
    const rule = current.cssRules[index];
    const show = () => {
      const position = rule ? [...current.cssRules].indexOf(rule) : -1;
      if (position !== -1) {
        current.deleteRule(position);
      }
    };
    // This must also run after dispose(), or the element would stay hidden.
    setTimeout(show, 3000);
    return show;
  } catch {
    return nothing;
  }
};

/** Hiding and removing are done with CSS, so that undoing them is safe. */
export const withVisibility = (change: Change): Change => {
  const { hide, remove, ...attributes } = fieldsOf(change.attributes);
  if (!hide && !remove) {
    return change;
  }
  const css: Fields = {
    ...change.css,
    ...(hide ? { visibility: "hidden" } : undefined),
    ...(remove ? { display: "none" } : undefined),
  };
  return { ...change, attributes, css };
};
/** The style attribute that a change gives an element, if it sets any. */
export const styleFor = (current: string, { attributes, css = {} }: Change) => {
  const style = attributes?.["style"];
  const own = style === undefined ? undefined : String(style);
  const names = Object.keys(css);
  if (!names.length) {
    return own;
  }
  const isNew = (name: string) =>
    !new RegExp(String.raw`${name}\s?:`, "u").test(own ?? "");
  const added = names
    .filter(isNew)
    .map((name) => `${name}:${String(css[name])};`)
    .join("");
  return own === undefined ? current + added : added + own;
};
