import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { validates } from "./form-rules.js";
import type { GuideDeck } from "./guide-deck.js";
import { findNode } from "./guide-model.js";
import { addNamedRules } from "./guide-styles.js";
import type { GuideList, Step } from "./guide-types.js";
import { at, textAt } from "./paths.js";
import { findOne, matchesSelector } from "./selectors.js";
import { isVisible } from "./visibility.js";

const channel = "formValidation";
const inputRest = 100;
const validMark = "data-pendo-field-valid";
const invalidRules = `input[${validMark}="false"]{border-color:red!important;outline-color:red!important}`;
const icons = {
  invalid: { color: "red", path: "M2 2L8 8M8 2L2 8" },
  unknown: { color: "gray", path: "M2 5H8" },
  valid: { color: "green", path: "M2 5L4 7L8 2" },
};
const iconOf = (name: keyof typeof icons) => {
  const { color, path } = icons[name];
  const space = "http://www.w3.org/2000/svg";
  const picture = document.createElementNS(space, "svg");
  const details = {
    fill: "none",
    height: "10",
    stroke: color,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": "2",
    viewBox: "0 0 10 10",
    width: "10",
  };
  for (const [key, value] of Object.entries(details)) {
    picture.setAttribute(key, value);
  }
  const line = document.createElementNS(space, "path");
  line.setAttribute("d", path);
  picture.append(line);
  const holder = document.createElement("div");
  holder.style.marginRight = "5px";
  holder.append(picture);
  return holder;
};

const block = (id: string, props: Fields, children: Value[]): Fields => ({
  children,
  props: { id, ...props },
  type: "div",
});
const words = (id: string, content: Value): Fields => ({
  content,
  props: {
    class: "_pendo-text-plain",
    id: `text-${id}`,
    style: { color: "gray", margin: 0 },
  },
  type: "p",
});
/** The tooltip of a field whose author made no content for it. */
const usualContent = (field: Fields, rule: Fields): Fields => {
  const rows = [words(`context-${String(field.id)}`, field.context)];
  if (rule.type) {
    const id = String(rule.id);
    rows.push(
      block(
        `rule-${id}`,
        {
          class: "text-row",
          style: { "align-items": "center", display: "flex" },
        },
        [words(id, rule.ruleText)]
      )
    );
  }
  const container = block(
    "pendo-guide-container",
    {
      class: "_pendo-step-container-styles",
      "data-caret-enabled": true,
      "data-caret-height": "15px",
      "data-caret-width": "15px",
      role: "dialog",
      style: {
        "background-color": "rgba(255, 255, 255, 1)",
        border: "1px solid #BBBBBB",
        "border-radius": "5px",
        "box-shadow": "0px 0px 10px 0px rgba(190, 190, 190, 0.5)",
        padding: "8px 12px",
      },
      tabindex: -1,
    },
    [
      {
        children: rows,
        props: { class: "_pendo-text-paragraph", style: {} },
        type: "div",
      },
    ]
  );
  const frame = block(
    "pendo-g-validation-tooltip-container",
    {
      class: "_pendo-step-container-size",
      "data-relative-alignment": true,
      "data-vertical-alignment": "Relative to Element",
      style: { display: "block", width: "300px", "z-index": 300_000 },
    },
    [container]
  );
  return block(
    "pendo-base",
    { class: "_pendo-step-container", "data-layout": "tooltipBlank" },
    [{ css: [], props: { type: "text/css" }, type: "style" }, frame]
  );
};

interface FormValidationOptions {
  context: Context;
  deck: Pick<GuideDeck, "hide" | "showStep">;
  guides: GuideList;
}
const fieldOf = (step: Step) => fieldsOf(step.attributes.field);
const ruleOf = (step: Step) => fieldsOf(listOf(fieldOf(step).rules)[0]);
const selectorOf = (step: Step) => textAt(step.data, "elementPathRule") ?? "";
const matches = (element: Element, step: Step | undefined) =>
  step !== undefined &&
  selectorOf(step) !== "" &&
  matchesSelector(element, selectorOf(step));
const colorRule = (step: Step, color: string) => {
  const id = `text-${String(ruleOf(step).id)}`;
  const node =
    step.content &&
    findNode(step.content, (item) => at(item, "props.id") === id);
  if (node) {
    const props = fieldsOf(node.props);
    node.props = { ...props, style: { ...fieldsOf(props.style), color } };
  }
};
const addIcon = (step: Step, name: keyof typeof icons) => {
  const id = CSS.escape(`rule-${String(ruleOf(step).id)}`);
  step.view?.base.querySelector(`#${id}`)?.prepend(iconOf(name));
};
/** Explain the rules of form fields in tooltips, and check what the visitor types. */
export const createFormValidation = ({
  context: { config, signal },
  deck,
  guides,
}: FormValidationOptions) => {
  const isOn = config.flag("formValidation");
  /** What the visitor left in each field: right, wrong, or not looked at yet. */
  const results = new WeakMap<Step, boolean | null>();
  let current: Step | undefined;
  let isValid: boolean | null | undefined;
  let isListening = false;
  /** Fields of the page that carry a mark. */
  const marked = new Set<Element>();
  const mark = (element: Element, valid: boolean | null | undefined) => {
    if (valid === false) {
      element.setAttribute(validMark, "false");
      marked.add(element);
    } else {
      element.removeAttribute(validMark);
      marked.delete(element);
    }
  };
  const validating = () =>
    guides.all().filter((guide) => guide.launchMethod === "form");
  const resultOf = (step: Step) => {
    const known = results.get(step);
    return known === undefined && fieldOf(step).isValid === null ? null : known;
  };
  const forget = () => {
    if (current) {
      deck.hide(current);
    }
    current = undefined;
    isValid = undefined;
  };
  const choose = (element: Element) => {
    forget();
    for (const guide of validating()) {
      const step = guide.steps.find((item) => matches(element, item));
      if (step) {
        current = step;
        isValid = resultOf(step);
        return step;
      }
    }
  };
  const check = (field: HTMLInputElement, step: Step) => {
    const { options, type } = ruleOf(step);
    const valid = validates(String(type), field.value, fieldsOf(options));
    if (valid === undefined) {
      return;
    }
    isValid = valid;
    const isFirst = resultOf(step) === null;
    const failed = isFirst ? "unknown" : "invalid";
    colorRule(step, valid ? "green" : icons[failed].color);
    if (!isFirst) {
      mark(field, valid);
    }
    deck.hide(step);
    deck.showStep(step, "api");
    addIcon(step, valid ? "valid" : failed);
  };
  const onFocus = ({ target }: Event) => {
    if (!isListening || !(target instanceof HTMLInputElement)) {
      return;
    }
    const step = choose(target);
    if (!step) {
      return;
    }
    const rule = ruleOf(step);
    step.content ??= usualContent(fieldOf(step), rule);
    deck.showStep(step, "api");
    if (rule.type) {
      const known = isValid ? "valid" : "invalid";
      addIcon(step, resultOf(step) === null ? "unknown" : known);
    }
    if (fieldOf(step).value !== "") {
      check(target, step);
    }
  };
  const onBlur = ({ target }: Event) => {
    if (!current || !(target instanceof Element)) {
      return;
    }
    if (matches(target, current)) {
      mark(target, isValid);
    }
    if (resultOf(current) === null && isValid === false) {
      colorRule(current, "red");
    }
    if (isValid !== undefined) {
      results.set(current, isValid);
    }
    forget();
  };
  const onInput = ({ target }: Event) => {
    if (!(target instanceof HTMLInputElement)) {
      return;
    }
    const step = matches(target, current) ? current : choose(target);
    if (step) {
      check(target, step);
    }
  };
  if (isOn) {
    let waiting: ReturnType<typeof setTimeout> | undefined;
    document.addEventListener("focusin", onFocus, { signal });
    document.addEventListener("focusout", onBlur, { signal });
    document.addEventListener(
      "input",
      (event) => {
        clearTimeout(waiting);
        waiting = setTimeout(() => onInput(event), inputRest);
      },
      { signal }
    );
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(waiting);
        for (const element of marked) {
          element.removeAttribute(validMark);
        }
        marked.clear();
      },
      { once: true }
    );
  }
  return {
    /** Forms have a channel of their own, so their tooltips do not hold up guides. */
    receive() {
      if (!isOn || validating().length === 0) {
        return;
      }
      for (const guide of validating()) {
        guide.channel = channel;
      }
      const remove = addNamedRules(
        "pendo-form-validation-styles",
        invalidRules,
        config
      );
      signal.addEventListener("abort", remove, { once: true });
    },
    stop() {
      isListening = false;
      forget();
    },
    /** Close the tooltip when its field is gone. */
    update() {
      isListening = isOn;
      if (current && !isVisible(findOne(selectorOf(current)))) {
        forget();
      }
    },
  };
};
export type FormValidation = ReturnType<typeof createFormValidation>;
