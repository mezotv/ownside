import { element } from "@ownside/widget/dom";

import { icon } from "./icons.js";
import type { IconName } from "./icons.js";

export interface Entry {
  label: string;
  value: string;
}
interface Dropdown {
  className: string;
  entries: readonly Entry[];
  label: string;
  name: IconName;
  onChange: (entry: Entry) => void;
  /** Heading above the entries. */
  title?: string;
  text: string;
}

/** A button that opens a list of choices. */
export const createDropdown = ({
  className,
  entries,
  label,
  name,
  onChange,
  text,
  title,
}: Dropdown) => {
  const caption = element("span", { class: "fc-caption" }, text);
  const button = element(
    "button",
    {
      "aria-expanded": "false",
      "aria-haspopup": "listbox",
      "aria-label": label,
      class: "fc-select",
      type: "button",
    },
    caption,
    icon(name, name === "dropdown" ? 12 : 8)
  );
  const node = element("div", { class: `fc-dropdown ${className}` }, button);
  let list: HTMLElement | undefined;
  const close = () => {
    list?.remove();
    list = undefined;
    button.setAttribute("aria-expanded", "false");
  };
  const open = () => {
    const options = entries.map((entry) => {
      const option = element(
        "button",
        { class: "fc-option", role: "option", type: "button" },
        entry.label
      );
      option.addEventListener("click", () => {
        close();
        button.focus();
        onChange(entry);
      });
      return option;
    });
    list = element(
      "div",
      { class: "fc-options", role: "listbox" },
      title ? element("div", { class: "fc-options-title" }, title) : null,
      ...options
    );
    node.append(list);
    button.setAttribute("aria-expanded", "true");
    options[0]?.focus();
  };
  button.addEventListener("click", () => (list ? close() : open()));
  node.addEventListener("focusout", ({ relatedTarget }) => {
    if (relatedTarget instanceof Node && !node.contains(relatedTarget)) {
      close();
    }
  });
  node.addEventListener("keydown", (event) => {
    if (!list) {
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
      button.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const options = [...list.querySelectorAll("button")];
      const at = options.findIndex((option) => option.matches(":focus"));
      options.at((at + step) % options.length)?.focus();
    }
  });
  return {
    node,
    setText(value: string) {
      caption.textContent = value;
    },
  };
};
