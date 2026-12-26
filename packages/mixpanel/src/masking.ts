import { surroundingElement } from "@ownside/replay/dom";
import type { PrivacyOptions } from "@ownside/replay/privacy";

import { hasPrivateName } from "./elements.js";
import type { MixpanelSettings } from "./options.js";

type MaskConfig = Pick<
  MixpanelSettings<never>,
  | "record_mask_all_inputs"
  | "record_mask_all_text"
  | "record_mask_input_selector"
  | "record_mask_text_class"
  | "record_mask_text_selector"
  | "record_unmask_input_selector"
  | "record_unmask_text_selector"
>;
const alwaysMasked = ".mp-mask, .fs-mask, .amp-mask, .rr-mask, .ph-mask";
/** What a visitor types into an editor is masked like an input. */
const editor = '[contenteditable]:not([contenteditable="false" i])';
const longest = 10_000;
const join = (selectors: string | string[] | undefined) =>
  selectors ? [selectors].flat().join(",") : "";
const isInside = (element: Element, selector: string) =>
  selector !== "" && element.closest(selector) !== null;
/** The same, continuing from a frame or a shadow root to the element that holds it. */
const isAnyAround = (start: Element, selector: string) => {
  let element: Element | null = selector === "" ? null : start;
  while (element) {
    if (element.matches(selector)) {
      return true;
    }
    element = surroundingElement(element);
  }
  return false;
};

/** Fields that stay masked, whatever the options say. */
const isPrivateField = (element: Element) => {
  const type = (element.getAttribute("type") ?? "").toLowerCase();
  const autocomplete = (
    element.getAttribute("autocomplete") ?? ""
  ).toLowerCase();
  return (
    ["password", "email", "tel", "hidden"].includes(type) ||
    (autocomplete !== "" && autocomplete !== "off") ||
    element.matches("[data-rr-is-password]") ||
    hasPrivateName(element)
  );
};

/** Mask every text and value unless an option exempts it. A failing rule masks. */
export const createMasks = (
  config: MaskConfig,
  report: (message: string) => void
): PrivacyOptions => {
  const inputs = {
    mask: join(config.record_mask_input_selector),
    maskAll: config.record_mask_all_inputs ?? true,
    unmask: join(config.record_unmask_input_selector),
  };
  const maskedClass = config.record_mask_text_class;
  const pattern = maskedClass instanceof RegExp ? maskedClass : undefined;
  const texts = {
    mask: [
      join(config.record_mask_text_selector),
      maskedClass && !pattern ? `.${String(maskedClass)}` : "",
    ]
      .filter(Boolean)
      .join(","),
    maskAll:
      config.record_mask_all_text ??
      config.record_mask_text_selector === undefined,
    unmask: join(config.record_unmask_text_selector),
  };
  const isMasked = (element: Element, rules: typeof inputs) =>
    rules.maskAll
      ? !isInside(element, rules.unmask)
      : isAnyAround(element, rules.mask) || isAnyAround(element, alwaysMasked);
  const mask = (value: string, decide: () => boolean) => {
    if (!value.trim()) {
      return value;
    }
    let masked = true;
    try {
      masked = decide();
    } catch (error) {
      report(`Masking failed; the text stays masked: ${String(error)}`);
    }
    return masked ? "*".repeat(Math.min(value.length, longest)) : value;
  };
  return {
    maskAllInputs: true,
    maskAllText: true,
    maskInputFn: (value, element) =>
      mask(value, () => isPrivateField(element) || isMasked(element, inputs)),
    maskTextFn: (value, element) =>
      mask(value, () => {
        if (!element) {
          return false;
        }
        const hasMaskedClass =
          pattern !== undefined &&
          [...element.classList].some((name) => name.search(pattern) !== -1);
        const isTyped =
          isAnyAround(element, editor) && isMasked(element, inputs);
        return hasMaskedClass || isTyped || isMasked(element, texts);
      }),
  };
};
