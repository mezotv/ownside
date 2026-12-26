import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";
import { deepActiveElement } from "@ownside/widget/focus";
import type { Scope } from "@ownside/widget/scope";

import type { Appearance } from "./branding.js";
import type { Engine } from "./engine.js";
import { icon } from "./icons.js";
import type { IconName } from "./icons.js";
import type { Text } from "./labels.js";
import type { Agent } from "./messages.js";
import type { Tooltip } from "./tooltip-view.js";

/** What the parts of the chat window share. */
export interface Ui {
  readonly appearance: Appearance;
  engine: Engine;
  /** Read the state again and show it. */
  refresh: () => void;
  root: ShadowRoot;
  scope: Scope;
  text: Text;
  tooltip: Tooltip;
}

export interface ActionOptions {
  checked?: boolean | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
  /** Whether what the button opens is open. */
  expanded?: boolean | undefined;
  /** Finds the button again after its surroundings were built anew. */
  focus?: string | undefined;
  icon?: IconName | undefined;
  /** The name for screen readers when it differs from the content. */
  label?: string | undefined;
  onClick: (event: MouseEvent) => void;
  pressed?: boolean | undefined;
  role?: string | undefined;
}

export const action = (options: ActionOptions, ...children: Child[]) => {
  const button = element(
    "button",
    {
      "aria-checked":
        options.checked === undefined ? undefined : String(options.checked),
      "aria-expanded":
        options.expanded === undefined ? undefined : String(options.expanded),
      "aria-label": options.label,
      "aria-pressed":
        options.pressed === undefined ? undefined : String(options.pressed),
      class: options.className,
      "data-focus": options.focus ?? options.label,
      disabled: options.disabled,
      role: options.role,
      type: "button",
    },
    options.icon && icon(options.icon),
    ...children
  );
  button.addEventListener("click", options.onClick);
  return button;
};

/** Text that only screen readers get. */
export const hidden = (text: string) => element("span", { class: "sr" }, text);
export const status = (text = "", className = "sr") =>
  element("span", { class: className, role: "status" }, text);

/** Write a text only when it changed, so that screen readers do not repeat it. */
export const setText = (node: HTMLElement, text: string) => {
  if (node.textContent !== text) {
    node.textContent = text;
  }
};
export const setAttribute = (
  node: HTMLElement,
  name: string,
  value: string | undefined
) => {
  if (value === undefined) {
    node.removeAttribute(name);
  } else if (node.getAttribute(name) !== value) {
    node.setAttribute(name, value);
  }
};

const isShown = (child: Child): child is Node | string =>
  child !== null && child !== undefined;

/** Rebuild the content of an element when its signature changes. Focus stays in place. */
export const createSlot = (node: HTMLElement) => {
  let shown: string | undefined;
  return (signature: string, build: () => Child[]) => {
    if (signature === shown) {
      return false;
    }
    shown = signature;
    const active = deepActiveElement();
    const name =
      active instanceof HTMLElement && node.contains(active)
        ? active.dataset.focus
        : undefined;
    node.replaceChildren(...build().filter(isShown));
    if (name) {
      node
        .querySelector<HTMLElement>(`[data-focus="${CSS.escape(name)}"]`)
        ?.focus();
    }
    return true;
  };
};

/** Move through the items of a menu or list with the arrow keys. */
export const moveWithArrows = (container: HTMLElement, selector: string) => {
  container.addEventListener("keydown", (event) => {
    const steps = new Map([
      ["ArrowDown", 1],
      ["ArrowLeft", -1],
      ["ArrowRight", 1],
      ["ArrowUp", -1],
    ]);
    const items = [...container.querySelectorAll<HTMLElement>(selector)];
    const active = deepActiveElement();
    const index = active instanceof HTMLElement ? items.indexOf(active) : -1;
    const step = steps.get(event.key);
    let next: HTMLElement | undefined;
    if (step !== undefined && index !== -1) {
      next = items[(index + step + items.length) % items.length];
    } else if (event.key === "Home") {
      next = items.at(0);
    } else if (event.key === "End") {
      next = items.at(-1);
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  });
};

/** The picture of the bot or of an agent. Names stand next to it, so it is decoration. */
export const avatar = (
  { appearance, engine }: Pick<Ui, "appearance" | "engine">,
  agent?: Agent,
  className = ""
) => {
  const node = element("span", {
    "aria-hidden": "true",
    class: `avatar ${className}`,
  });
  const letter = () => {
    if (agent) {
      node.replaceChildren(icon("person"));
      return;
    }
    const { account } = engine.context;
    node.replaceChildren(
      (appearance.letter ?? account.handle).trim().charAt(0).toUpperCase()
    );
  };
  const url = agent
    ? ((agent.defaultImage ? appearance.agentImage : undefined) ??
      agent.imageUrl)
    : appearance.avatar;
  letter();
  if (url) {
    const image = element("img", { alt: "", src: url });
    image.addEventListener("load", () => node.replaceChildren(image));
    // The picture is read at once and the letter stays until it is there.
    image.decoding = "async";
  }
  return node;
};
