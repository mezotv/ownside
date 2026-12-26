import { memberOf } from "@ownside/core/forms";

import type { Config } from "./config.js";
import type { Context } from "./context.js";
import type { Step } from "./guide-types.js";
import { fieldsAt, textAt } from "./paths.js";
import { findAll, findOne } from "./selectors.js";

/** Where the page wants guides to live. The default is the body. */
export const attachPointOf = (config: Config): Element => {
  const setting = config.setting("guides.attachPoint");
  if (config.text("guides.attachPoint")) {
    return (
      findOne(config.text("guides.attachPoint")) ??
      document.createElement("div")
    );
  }
  const found =
    setting instanceof Element
      ? setting
      : config.callback("guides.attachPoint")?.();
  return found instanceof Element ? found : document.body;
};
/** The callback for the attach point is code of the page, which can end consent. */
export const mayMount = ({ consent, signal }: Context) =>
  !signal.aborted && consent.allowsGuides() && consent.allowsIdentity();
/** Put a step into the part of the page that it was made for. */
const embed = (step: Step, base: HTMLElement) => {
  const { method, selector } = fieldsAt(step.guide.attributes, "embedConfig");
  const host = findOne(String(selector));
  if (!host) {
    return false;
  }
  const container = base.querySelector("#pendo-guide-container");
  if (container) {
    container.id = `pendo-guide-container-${step.id}`;
    base.id = `pendo-base-${step.id}`;
  }
  if (method === "replace") {
    host.replaceChildren(base);
  } else if (method === "prepend") {
    host.prepend(base);
  } else {
    host.append(base);
  }
  return true;
};
/** Browsers draw open dialogs above everything. A step inside one shows above it too. */
const dialogFor = (step: Step) => {
  const { selector } = fieldsAt(step.attributes, "popover");
  return (
    findOne(textAt({ selector }, "selector")) ??
    (step.target &&
      memberOf(step.target, "closest").call(step.target, "dialog:modal")) ??
    document.activeElement?.closest("dialog:modal") ??
    findAll("dialog:modal").at(-1)
  );
};
/** Show a step above an open dialog, when its author allows that. */
export const raiseAsPopover = (step: Step, base: HTMLElement) => {
  const { enabled } = fieldsAt(step.attributes, "popover");
  const dialog = enabled ? dialogFor(step) : undefined;
  if (!dialog || step.guide.attributes.embedConfig) {
    return;
  }
  dialog.append(base);
  base.setAttribute("popover", "manual");
  try {
    base.showPopover();
  } catch {
    base.removeAttribute("popover");
  }
};
export const mountStep = (step: Step, base: HTMLElement, context: Context) => {
  if (step.guide.attributes.embedConfig) {
    return mayMount(context) && embed(step, base);
  }
  const point = attachPointOf(context.config);
  if (!mayMount(context)) {
    return false;
  }
  point.append(base);
  return true;
};
