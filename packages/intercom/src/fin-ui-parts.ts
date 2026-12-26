import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { idOf, rowsOf } from "./data.js";
import { button, card, heading, row } from "./ui.js";

/** Longest text that the service takes. */
const longest = new Map([
  ["longText", 1000],
  ["shortText", 255],
]);

export const propsOf = (node: Fields) => fieldsOf(node.props);
export const childrenOf = (node: Fields) => rowsOf(node.children);

/** What the parts of a form read and change. */
export interface FormContext {
  change: (id: string, value: Value) => void;
  content: Fields;
  errors: Fields;
  /** The visitor cannot change the answers now. */
  locked: boolean;
  /** Run an action, with all answers or without them. */
  press: (id: string, withAnswers: boolean) => void;
  values: Fields;
  /** Whether an action can run now. */
  works: (id: string) => boolean;
}
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Drawer = (node: Fields, context: FormContext) => Child;

const noteOf = (node: Fields, { content, errors }: FormContext) => {
  const id = idOf(node.id);
  const error = textOf(errors[id]);
  const known = fieldsOf(fieldsOf(content.fields)[id]);
  return {
    invalid: error !== undefined || known.tone === "error",
    text: error ?? textOf(known.note),
  };
};
const labelOf = (node: Fields) => {
  const { label, required } = propsOf(node);
  return `${textOf(label) ?? ""}${required ? "*" : ""}`;
};
const attributesOf = (node: Fields, context: FormContext) => ({
  "aria-invalid": noteOf(node, context).invalid ? "true" : null,
  "aria-required": propsOf(node).required ? "true" : null,
  disabled: context.locked,
});
/** An input with what the service says about it. */
const noted = (node: Fields, context: FormContext, ...children: Child[]) => {
  const { invalid, text } = noteOf(node, context);
  return element(
    "div",
    { class: "question" },
    ...children,
    text ? element("p", { role: invalid ? "alert" : null }, text) : null
  );
};
const field = (node: Fields, context: FormContext, input: Control) => {
  const id = idOf(node.id);
  const value = context.values[id];
  input.value = textOf(value) ?? numberOf(value)?.toString() ?? "";
  for (const type of ["change", "input"]) {
    input.addEventListener(type, () => {
      context.change(id, input.value || null);
    });
  }
  return noted(
    node,
    context,
    element("label", {}, element("span", {}, labelOf(node)), input)
  );
};
const box = (
  node: Fields,
  context: FormContext,
  label: string,
  checked: boolean,
  set: (checked: boolean) => void
) => {
  const input = element("input", {
    ...attributesOf(node, context),
    type: "checkbox",
  });
  input.checked = checked;
  input.addEventListener("change", () => set(input.checked));
  return element("label", { class: "option" }, input, label);
};

const texts = (node: Fields) => listOf(propsOf(node).options).filter(isText);
const choices = (node: Fields, context: FormContext) => {
  const id = idOf(node.id);
  let chosen = listOf(context.values[id]);
  return noted(
    node,
    context,
    element(
      "fieldset",
      { class: "question" },
      element("legend", {}, labelOf(node)),
      ...texts(node).map((text) =>
        box(node, context, text, chosen.includes(text), (checked) => {
          const others = chosen.filter((item) => item !== text);
          chosen = checked ? [...others, text] : others;
          context.change(id, chosen);
        })
      )
    )
  );
};
const choice = (node: Fields, context: FormContext) =>
  field(
    node,
    context,
    element(
      "select",
      attributesOf(node, context),
      ...["", ...texts(node)].map((text) =>
        element("option", { value: text }, text || "–")
      )
    )
  );
const group: Drawer = (node, context) => {
  const { caption, headline } = propsOf(node);
  return card(
    headline ? heading(textOf(headline) ?? "") : null,
    caption ? element("p", {}, textOf(caption)) : null,
    // oxlint-disable-next-line no-use-before-define -- Groups can hold groups.
    ...childrenOf(node).map((child) => drawNode(child, context))
  );
};
const drawers = new Map<string, Drawer>([
  [
    "Actions",
    (node, { press, works }) =>
      element(
        "div",
        { class: "inline" },
        ...rowsOf(propsOf(node).actions).map((action) => {
          const id = idOf(action.id);
          const control = button(
            textOf(action.label) ?? "",
            () => press(id, true),
            action.style === "primary" ? "primary" : "secondary"
          );
          control.disabled = !works(id);
          return control;
        })
      ),
  ],
  ["Card", group],
  [
    "Carousel",
    (node, context) =>
      element(
        "div",
        { class: "slides", role: "list", tabindex: 0 },
        ...childrenOf(node).map((child) =>
          element(
            "div",
            { role: "listitem" },
            // oxlint-disable-next-line no-use-before-define -- Slides can hold groups.
            drawNode(child, context)
          )
        )
      ),
  ],
  [
    "Checkbox",
    (node, context) => {
      const id = idOf(node.id);
      return noted(
        node,
        context,
        box(node, context, labelOf(node), context.values[id] === true, (on) =>
          context.change(id, on)
        )
      );
    },
  ],
  [
    "DateTime",
    (node, context) =>
      field(
        node,
        context,
        element("input", { ...attributesOf(node, context), type: "date" })
      ),
  ],
  [
    "Group",
    (node, context) =>
      element(
        "div",
        {},
        // oxlint-disable-next-line no-use-before-define -- Groups can hold groups.
        ...childrenOf(node).map((child) => drawNode(child, context))
      ),
  ],
  [
    "Image",
    (node) => {
      const { alt, src } = propsOf(node);
      const image = element("img", {
        alt: textOf(alt) ?? "",
        loading: "lazy",
        src: textOf(src),
      });
      image.addEventListener("error", () => image.remove(), { once: true });
      return image;
    },
  ],
  [
    "OptionList",
    (node, { press, works }) =>
      element(
        "div",
        { role: "group" },
        ...rowsOf(propsOf(node).options).map((option) => {
          const id = idOf(option.id);
          const control = row(
            textOf(option.label) ?? "",
            textOf(option.description),
            () => press(id, false)
          );
          control.disabled = !works(id);
          return control;
        })
      ),
  ],
  [
    "Rows",
    (node) =>
      element(
        "dl",
        { class: "facts" },
        ...rowsOf(propsOf(node).rows).flatMap(({ label, value }) => [
          element("dt", {}, textOf(label)),
          element("dd", {}, textOf(value)),
        ])
      ),
  ],
  [
    "Select",
    (node, context) =>
      propsOf(node).multiple ? choices(node, context) : choice(node, context),
  ],
  [
    "Text",
    (node) => {
      const { style, text } = propsOf(node);
      return element(
        "p",
        { class: style === "muted" ? "muted" : null },
        textOf(text)
      );
    },
  ],
  [
    "TextField",
    (node, context) => {
      const variant = textOf(propsOf(node).variant) ?? "";
      const attributes = {
        ...attributesOf(node, context),
        maxlength: longest.get(variant),
      };
      const input =
        variant === "longText"
          ? element("textarea", attributes)
          : element("input", {
              ...attributes,
              inputmode: variant === "number" ? "decimal" : null,
              type: "text",
            });
      return field(node, context, input);
    },
  ],
]);

/** Draw one part of a form that the service described. */
export const drawNode: Drawer = (node, context) =>
  drawers.get(textOf(node.type) ?? "")?.(node, context);
