import { element } from "@ownside/widget/dom";

import { nextNumber } from "../forms/ids.js";
import { drawIcon } from "./icons.js";
import { inline } from "./parts.js";

export interface Option {
  disabled?: boolean;
  /** Shown instead of the text while the list is closed. */
  short?: string;
  text: string;
  value: string;
}

/** A list of choices that opens on demand, usable with the keyboard. */
export const createSelect = (
  signal: AbortSignal,
  {
    label,
    onChange,
    opensUp = false,
    options,
    value,
  }: {
    label: string;
    onChange: (value: string) => void;
    opensUp?: boolean;
    options: Option[];
    value: string;
  }
) => {
  const id = `k-options-${nextNumber()}`;
  let chosen = value;
  let active = -1;
  const shown = inline("normal", "", { className: "k-grow k-clip" });
  const menu = element("ul", {
    class: `k-options${opensUp ? " k-up" : ""}`,
    id,
    role: "listbox",
  });
  const node = element(
    "div",
    {
      "aria-controls": id,
      "aria-expanded": "false",
      "aria-haspopup": "listbox",
      "aria-label": label,
      class: "kl-hub-select kl-hub-surface-content",
      role: "combobox",
      tabindex: 0,
    },
    shown,
    drawIcon("down", 16)
  );
  const items = options.map(({ disabled, text }, index) =>
    element(
      "li",
      {
        "aria-disabled": disabled ? "true" : undefined,
        id: `${id}-${index}`,
        role: "option",
      },
      text
    )
  );
  menu.append(...items);
  const write = () => {
    const found = options.find((option) => option.value === chosen);
    shown.textContent = found?.short ?? found?.text ?? "";
    for (const [index, item] of items.entries()) {
      item.setAttribute(
        "aria-selected",
        String(options[index]?.value === chosen)
      );
    }
  };
  const mark = (index: number) => {
    active = index;
    for (const [place, item] of items.entries()) {
      item.classList.toggle("k-active", place === index);
    }
    node.setAttribute("aria-activedescendant", items[index]?.id ?? "");
    items[index]?.scrollIntoView({ block: "nearest" });
  };
  const toggle = (isOpen: boolean) => {
    node.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      node.append(menu);
      mark(options.findIndex((option) => option.value === chosen));
    } else {
      menu.remove();
    }
  };
  const pick = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) {
      return;
    }
    toggle(false);
    if (option.value !== chosen) {
      chosen = option.value;
      write();
      onChange(chosen);
    }
  };
  node.addEventListener("click", ({ target }) => {
    const index = items.findIndex(
      (item) => target instanceof Node && item.contains(target)
    );
    if (index === -1) {
      toggle(!menu.isConnected);
    } else {
      pick(index);
    }
  });
  node.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape" && menu.isConnected) {
      event.stopPropagation();
      toggle(false);
    } else if (step) {
      event.preventDefault();
      if (menu.isConnected) {
        mark((active + step + options.length) % options.length);
      } else {
        toggle(true);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (menu.isConnected) {
        pick(active);
      } else {
        toggle(true);
      }
    }
  });
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if (target instanceof Node && !node.contains(target)) {
        toggle(false);
      }
    },
    { signal }
  );
  write();
  return node;
};
