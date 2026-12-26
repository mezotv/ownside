import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import { idOf, rowsOf } from "./data.js";
import type { IntercomLabels } from "./labels.js";
import { button } from "./ui.js";

/** What the parts of an app card need from the card. */
export interface CardContext {
  /** Handle a control. The verb is the one of the analytics reports. */
  act: (part: Fields, verb: "clicked" | "submitted") => void;
  /** Nothing can be used while an answer is on its way. */
  busy: boolean;
  focused: (part: Fields, kind: "input" | "textarea") => void;
  labels: IntercomLabels;
  openLink: (address: string) => void;
  values: Map<string, Value>;
}
type Drawer = (part: Fields, context: CardContext) => Child;

const heights = new Map([
  ["xs", 4],
  ["s", 8],
  ["m", 16],
  ["l", 24],
  ["xl", 32],
]);
const inlineMarks = /\[(?<label>[^[\]]+)\]\(|\*(?<strong>[^*]+)\*/gu;
const addressEnd = /[)\s]/gu;
const longestAddress = 2048;

const linkTo = (
  label: string,
  address: string,
  { openLink }: Pick<CardContext, "openLink">
) => {
  const href = safeLink(address);
  return href
    ? element(
        "a",
        { href, rel: "noopener noreferrer", target: "_blank" },
        label
      )
    : button(label, () => openLink(address), "link");
};
/** Text with links and bold words, in the notation of the apps. */
const words = (text: string, context: Pick<CardContext, "openLink">) => {
  const nodes: Child[] = [];
  let offset = 0;
  // Many links can share one missing end, so look for each end only once.
  let end = -1;
  const readAddress = (from: number) => {
    if (end < from) {
      addressEnd.lastIndex = from;
      end = addressEnd.exec(text)?.index ?? text.length;
    }
    const isClosed = text[end] === ")" && end - from <= longestAddress;
    return isClosed ? text.slice(from, end) : "";
  };
  inlineMarks.lastIndex = 0;
  for (
    let match = inlineMarks.exec(text);
    match;
    match = inlineMarks.exec(text)
  ) {
    const { label = "", strong } = match.groups ?? {};
    const from = match.index + match[0].length;
    const address = strong === undefined ? readAddress(from) : "";
    if (strong === undefined && !address) {
      // The label can still hold bold words.
      inlineMarks.lastIndex = match.index + 1;
    } else {
      nodes.push(
        text.slice(offset, match.index),
        address
          ? linkTo(label, address, context)
          : element("strong", {}, strong ?? "")
      );
      offset = address ? end + 1 : from;
      inlineMarks.lastIndex = offset;
    }
  }
  return [...nodes, text.slice(offset)];
};

const drawText: Drawer = (part, context) => {
  const text = textOf(part.text);
  if (!text) {
    return null;
  }
  const { align, style } = part;
  return element(
    style === "header" ? "h4" : "p",
    {
      class: style === "muted" ? "muted" : undefined,
      "data-align": align === "center" || align === "right" ? align : undefined,
      role: style === "error" ? "alert" : undefined,
    },
    ...words(text, context)
  );
};

const isOff = (part: Fields, { busy }: CardContext) =>
  busy || part.disabled === true;
const stateOf = ({ saveState, save_state: state }: Fields) =>
  textOf(saveState) ?? textOf(state);
const labelled = (part: Fields, ...controls: Child[]) => {
  const label = textOf(part.label);
  return element(
    "div",
    { class: "question", "data-state": stateOf(part) },
    label ? element("span", { class: "muted" }, label) : null,
    ...controls
  );
};
const nameOf = (part: Fields) =>
  textOf(part.aria_label) ?? textOf(part.label) ?? textOf(part.placeholder);

const drawField =
  (tag: "input" | "textarea"): Drawer =>
  (part, context) => {
    const { act, focused, labels, values } = context;
    const id = idOf(part.id);
    const field = element(tag, {
      "aria-invalid": stateOf(part) === "failed" || part.error ? "true" : null,
      "aria-label": nameOf(part),
      disabled: isOff(part, context),
      placeholder: textOf(part.placeholder),
    });
    field.value = idOf(values.get(id));
    field.addEventListener("input", () => values.set(id, field.value));
    field.addEventListener("focus", () => focused(part, tag));
    if (tag === "textarea" || !part.action) {
      return labelled(part, field);
    }
    const submit = button(labels.submit, () => act(part, "submitted"));
    submit.disabled = isOff(part, context);
    field.addEventListener("keydown", (event) => {
      if (
        event instanceof KeyboardEvent &&
        event.key === "Enter" &&
        !event.isComposing
      ) {
        event.preventDefault();
        act(part, "submitted");
      }
    });
    return labelled(part, element("div", { class: "inline" }, field, submit));
  };

const drawDropdown: Drawer = (part, context) => {
  const { values } = context;
  const id = idOf(part.id);
  const select = element(
    "select",
    { "aria-label": nameOf(part), disabled: isOff(part, context) },
    element("option", { value: "" }, ""),
    ...rowsOf(part.options).map((option) =>
      element(
        "option",
        { disabled: option.disabled === true, value: idOf(option.id) },
        textOf(option.text)
      )
    )
  );
  select.value = idOf(values.get(id));
  select.addEventListener("change", () => values.set(id, select.value));
  return labelled(part, select);
};

const drawChoices: Drawer = (part, context) => {
  const { act, values } = context;
  const id = idOf(part.id);
  const choices = rowsOf(part.options).map((option) => {
    const choice = idOf(option.id);
    const node = button(textOf(option.text) ?? "", () => {
      values.set(id, choice);
      for (const other of choices) {
        other.setAttribute("aria-pressed", String(other === node));
      }
      if (fieldsOf(part.action).type === "submit") {
        act(part, "submitted");
      }
    });
    node.disabled = isOff(part, context) || option.disabled === true;
    node.setAttribute("aria-pressed", String(values.get(id) === choice));
    return node;
  });
  return labelled(
    part,
    element(
      "div",
      { "aria-label": nameOf(part), class: "choices", role: "group" },
      ...choices
    )
  );
};

const drawCheckboxes: Drawer = (part, context) => {
  const { values } = context;
  const id = idOf(part.id);
  const chosen = () => listOf(values.get(id)).filter(isText);
  const boxes = rowsOf(part.options).map((option) => {
    const choice = idOf(option.id);
    const box = element("input", {
      checked: chosen().includes(choice),
      disabled: isOff(part, context) || option.disabled === true,
      type: "checkbox",
    });
    box.addEventListener("change", () => {
      const others = chosen().filter((item) => item !== choice);
      values.set(id, box.checked ? [...others, choice] : others);
    });
    return element("label", { class: "option" }, box, textOf(option.text));
  });
  return labelled(
    part,
    element("div", { "aria-label": nameOf(part), role: "group" }, ...boxes)
  );
};

const picture = (part: Fields, url: Value) =>
  element("img", {
    alt: textOf(part.alt) ?? "",
    class: part.rounded === true ? "round" : undefined,
    height: idOf(part.height) || undefined,
    src: textOf(url),
    width: idOf(part.width) || undefined,
  });
const drawImage: Drawer = (part, context) => {
  const image = picture(part, part.url);
  const { type, url } = fieldsOf(part.action);
  if (type !== "url" || !url) {
    return image;
  }
  const node = button("", () => context.act(part, "clicked"), "plain");
  node.disabled = isOff(part, context);
  node.append(image);
  return node;
};

const drawItem = (item: Fields, off: boolean, { act }: CardContext) => {
  const detail = [textOf(item.subtitle), textOf(item.tertiary_text)]
    .filter(Boolean)
    .join(" • ");
  const children = [
    item.image
      ? picture(
          {
            height: item.image_height,
            rounded: item.rounded_image,
            width: item.image_width,
          },
          item.image
        )
      : null,
    element(
      "span",
      {},
      element("strong", {}, textOf(item.title)),
      detail ? element("span", { class: "detail" }, detail) : null
    ),
  ];
  if (!item.action) {
    return element("div", { class: "row" }, ...children);
  }
  const node = element(
    "button",
    {
      class: "row",
      disabled: off || item.disabled === true || item.loading === true,
      type: "button",
    },
    ...children
  );
  node.addEventListener("click", () => act(item, "clicked"));
  return node;
};

const drawButton: Drawer = (part, context) => {
  const { act, labels } = context;
  const loading = part.loading === true;
  const primary = (textOf(part.style) ?? "primary") === "primary";
  const node = button(
    loading ? labels.loading : (textOf(part.label) ?? ""),
    () => act(part, "clicked"),
    primary ? "primary" : "secondary"
  );
  node.disabled = loading || isOff(part, context);
  return node;
};

const drawers = new Map<string, Drawer>([
  ["button", drawButton],
  ["checkbox", drawCheckboxes],
  [
    "data-table",
    ({ items }) =>
      element(
        "dl",
        { class: "facts" },
        ...rowsOf(items).flatMap(({ field, value }) => [
          element("dt", {}, idOf(field)),
          element("dd", {}, idOf(value)),
        ])
      ),
  ],
  ["divider", () => element("hr")],
  ["dropdown", drawDropdown],
  ["image", drawImage],
  ["input", drawField("input")],
  [
    "list",
    (part, context) =>
      element(
        "div",
        {},
        ...rowsOf(part.items).map((item) =>
          drawItem(item, isOff(part, context), context)
        )
      ),
  ],
  ["single-select", drawChoices],
  [
    "spacer",
    ({ size }) => {
      const node = element("div", { "aria-hidden": "true" });
      node.style.height = `${heights.get(textOf(size) ?? "") ?? 8}px`;
      return node;
    },
  ],
  ["text", drawText],
  ["textarea", drawField("textarea")],
]);

const texts = new Set(["dropdown", "input", "single-select", "textarea"]);
/** Values that a card starts with. What the visitor entered before stays. */
export const startValues = (
  parts: readonly Fields[],
  before: ReadonlyMap<string, Value>
) => {
  const values = new Map<string, Value>();
  for (const part of parts) {
    const id = idOf(part.id);
    const type = textOf(part.type) ?? "";
    if (texts.has(type)) {
      values.set(id, part.value ?? before.get(id) ?? "");
    } else if (type === "checkbox") {
      values.set(id, part.value ?? before.get(id) ?? []);
    }
  }
  return values;
};

/** Draw the parts that an app of the workspace put on its card. */
export const drawCardParts = (
  parts: readonly Fields[],
  context: CardContext
) => {
  const saving = parts.some(
    (part) => part.loading === true || stateOf(part) === "saving"
  );
  return parts.flatMap((part) => {
    const node = drawers.get(textOf(part.type) ?? "")?.(part, {
      ...context,
      busy: context.busy || saving,
    });
    return node ? [node] : [];
  });
};
