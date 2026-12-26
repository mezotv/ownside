import { trapFocus } from "@ownside/widget/focus";

import { addStyle, glyph, node } from "./dom.js";
import type { ConsentCategories, ConsentChoice } from "./privacy-consent.js";
import { policies } from "./privacy-settings.js";
import type {
  BannerModal,
  BannerSection,
  BannerSetting,
} from "./privacy-settings.js";
import { bannerStyle, modalStyle } from "./privacy-style.js";

const cross = () => glyph("M5 5 27 27M27 5 5 27", { id: "Layer_1" });
const optional = ["analytics", "advertisement", "functionality"] as const;
const parentId = "hs-banner-parent";
const appear = "hs-banner-optimization-animation";

interface ButtonOptions {
  className?: string;
  html?: string;
  id: string;
  label?: string | undefined;
  press: () => void;
  signal: AbortSignal;
  tab?: number;
  text?: string;
}
const button = ({
  className,
  html,
  id,
  label,
  press,
  signal,
  tab,
  text,
}: ButtonOptions) => {
  const element = node("button", {
    "aria-label": label || undefined,
    class: className,
    id,
    tabindex: tab,
  });
  if (text !== undefined) {
    element.textContent = text;
  } else if (html === undefined) {
    element.append(cross());
  } else {
    // The settings reader has already reduced the wording to plain markup.
    element.innerHTML = html;
  }
  element.addEventListener("click", press, { signal });
  return element;
};
const wording = (tag: "div" | "p" | "span", html: string, id?: string) => {
  const element = node(tag, { id });
  element.innerHTML = html;
  return element;
};

export interface BannerActions {
  acceptAll: () => void;
  choose: (choice: ConsentChoice) => void;
  close: () => void;
  declineAll: () => void;
}
interface PanelOptions {
  look: string;
  setting: BannerSetting;
  signal: AbortSignal;
}

const isInside = (inner: Element, outer: Element) => {
  const small = inner.getBoundingClientRect();
  const large = outer.getBoundingClientRect();
  return (
    small.top >= large.top &&
    small.left >= large.left &&
    small.bottom <= large.bottom &&
    small.right <= large.right
  );
};

const toggle = (
  name: keyof ConsentChoice,
  isOn: boolean,
  changed: (value: boolean) => void,
  signal: AbortSignal
) => {
  const id = `hs-category-toggle-${name}`;
  const help = node("span", { class: "hs-hidden", id: `${id}-help-text` });
  const input = node("input", {
    "aria-describedby": help.id,
    class: "hs-toggle-switch-input",
    "data-test-id": id,
    id,
    tabindex: 0,
    type: "checkbox",
  });
  const element = node(
    "div",
    {},
    node("div", { class: "hs-toggle-switch-nob" }),
    node("label", { for: id }, help),
    input
  );
  const show = (value: boolean) => {
    element.className = `hs-toggle-switch ${value ? "hs-toggle-selected-flag" : ""}`;
    help.textContent = `${name} cookies ${value ? "allowed" : "disallowed"}`;
    input.checked = value;
    input.setAttribute("aria-pressed", String(value));
  };
  show(isOn);
  input.addEventListener(
    "change",
    () => {
      show(input.checked);
      changed(input.checked);
    },
    { signal }
  );
  return { element, show };
};

const categoryRow = (
  name: keyof ConsentCategories,
  { description, label, toggleLabel }: BannerSection,
  body: Element,
  signal: AbortSignal,
  control?: Element
) => {
  const arrow = glyph("M11 5 21 16 11 27", { id: "plus-icon-svg" });
  const details = wording(
    "div",
    description,
    `hs-category-description-${name}`
  );
  details.style.maxHeight = "0px";
  const opener = node(
    "button",
    {
      "aria-controls": details.id,
      class: "hs-category-label",
      id: `hs-category-${name}`,
      tabindex: 0,
    },
    arrow,
    wording("span", label)
  );
  const always = toggleLabel ? wording("span", toggleLabel) : undefined;
  if (always) {
    always.className = "hs-always-active-label";
    always.setAttribute("aria-label", toggleLabel);
  }
  const row = node(
    "div",
    { class: "hs-category-row" },
    node("div", { class: "hs-category-row-header" }, opener, control, always),
    details
  );
  let isOpen = false;
  const show = () => {
    opener.setAttribute("aria-expanded", String(isOpen));
    arrow.setAttribute(
      "class",
      `description-accordion-arrow ${isOpen ? "rotated" : ""}`
    );
    details.className = `hs-category-description ${isOpen ? "visible" : ""}`;
    details.style.maxHeight = isOpen ? `${2 * details.scrollHeight}px` : "0px";
  };
  show();
  opener.addEventListener(
    "click",
    () => {
      isOpen = !isOpen;
      show();
      if (isOpen && !isInside(row, body)) {
        row.scrollIntoView({ behavior: "smooth" });
      }
    },
    { signal }
  );
  return row;
};

const modalView = (
  text: BannerModal,
  current: ConsentCategories,
  actions: BannerActions,
  signal: AbortSignal
) => {
  const choice = { ...current };
  const toggles = optional.map((name) => ({
    name,
    ...toggle(
      name,
      choice[name],
      (value) => {
        choice[name] = value;
      },
      signal
    ),
  }));
  const choose = (value: boolean) => {
    for (const { name, show } of toggles) {
      choice[name] = value;
      show(value);
    }
  };
  const categories = node("div", { id: "hs-categories-container" });
  const body = node(
    "div",
    { id: "hs-modal-body" },
    node(
      "div",
      { id: "hs-modal-body-container" },
      node(
        "div",
        { id: "hs-modal-introduction" },
        wording("span", text.introduction.label)
      ),
      node(
        "div",
        { id: "hs-modal-introduction-description" },
        wording("p", text.introduction.description)
      ),
      categories
    )
  );
  categories.append(
    categoryRow("necessary", text.necessary, body, signal),
    ...toggles.map(({ element, name }) =>
      categoryRow(name, text[name], body, signal, element)
    )
  );
  const footer = node(
    "div",
    { id: "hs-modal-footer-container" },
    button({
      id: "hs-modal-accept-all",
      press: () => {
        choose(true);
        actions.choose(choice);
      },
      signal,
      tab: 0,
      text: text.acceptAll,
    }),
    text.declineAll &&
      button({
        id: "hs-modal-decline-all",
        press: () => {
          choose(false);
          actions.declineAll();
        },
        signal,
        tab: 0,
        text: text.declineAll,
      }),
    button({
      id: "hs-modal-save-settings",
      press: () => actions.choose(choice),
      signal,
      tab: 0,
      text: text.save,
    })
  );
  const content = node(
    "div",
    {
      "aria-describedby": "hs-modal-introduction-description",
      "aria-labelledby": "hs-modal-introduction",
      "aria-modal": "true",
      id: "hs-modal-content",
      role: "alertdialog",
      tabindex: -1,
    },
    node(
      "div",
      { id: "hs-modal-header" },
      node(
        "div",
        { id: "hs-modal-header-container" },
        button({
          className: "hs-close-button",
          id: "hs-modal-close-button",
          label: "Close modal",
          press: actions.close,
          signal,
          tab: 0,
        })
      )
    ),
    body,
    node("div", { id: "hs-modal-footer" }, footer)
  );
  return {
    content,
    element: node("div", { "data-nosnippet": "true", id: "hs-modal" }, content),
  };
};

/** Put a panel on the page, and let it slide in once the page has loaded. */
const place = (panel: HTMLElement, { look, signal }: PanelOptions) => {
  if (!document.querySelector("#hs-banner-style")) {
    addStyle("hs-banner-style", bannerStyle, signal);
  }
  const parent = node("div", { id: parentId, style: look }, panel);
  document.body.append(parent);
  signal.addEventListener("abort", () => parent.remove(), { once: true });
  const start = () => panel.classList.add(appear);
  if (document.readyState === "complete") {
    start();
  } else {
    window.addEventListener("load", start, { once: true, signal });
  }
  return parent;
};

/** Tell visitors that their browser already sends an objection. */
export const gpcBanner = (options: PanelOptions, close: () => void) =>
  place(
    node(
      "div",
      {
        "aria-describedby": "hs-banner-gpc-wording",
        "data-nosnippet": "true",
        id: "hs-banner-gpc",
        role: "dialog",
      },
      node(
        "div",
        { id: "hs-banner-gpc-inner" },
        node(
          "div",
          { id: "hs-banner-gpc-header" },
          button({
            className: "hs-close-button",
            id: "hs-banner-gpc-close-button",
            label: "Dismiss banner",
            press: close,
            signal: options.signal,
          })
        ),
        wording("div", options.setting.gpc.text, "hs-banner-gpc-wording")
      )
    ),
    options
  );

interface ConsentBannerOptions extends PanelOptions {
  actions: BannerActions;
  current: () => ConsentCategories;
}
const withChoices = new Set<number>([
  policies.byCategory,
  policies.optOutByCategory,
]);
const withRefusal = new Set<number>([
  ...withChoices,
  policies.optIn,
  policies.optOut,
]);

/** Ask visitors what they permit. */
export const consentBanner = (options: ConsentBannerOptions) => {
  const { actions, current, setting, signal } = options;
  const { modal, ...text } = setting.text;
  const hasRefusal = withRefusal.has(setting.policy);
  let release: (() => void) | undefined;
  const controls: HTMLElement[] = [];
  const control = (from: Omit<ButtonOptions, "signal">) => {
    const element = button({ ...from, signal, tab: 0 });
    controls.push(element);
    return element;
  };
  const setReachable = (isReachable: boolean) => {
    for (const element of controls) {
      element.setAttribute("tabindex", isReachable ? "0" : "-1");
    }
  };
  const banner = node("div", {
    "aria-describedby": "hs-eu-policy-wording",
    "aria-label": "Cookie banner",
    class:
      setting.position === 1 ? "hs-cookie-notification-position-bottom" : "",
    "data-nosnippet": "true",
    id: "hs-eu-cookie-confirmation",
    role: "dialog",
    tabindex: -1,
  });
  const listen = () => {
    release?.();
    release = trapFocus(banner);
    banner.focus({ preventScroll: true });
  };
  const openModal = () => {
    setReachable(false);
    const parent = banner.parentElement;
    if (!modal || !parent || parent.children.length > 1) {
      return;
    }
    if (!document.querySelector("#hs-banner-modal-style")) {
      addStyle("hs-banner-modal-style", modalStyle, signal);
    }
    const close = () => {
      document.querySelector("#hs-modal")?.remove();
      setReachable(true);
      listen();
    };
    const view = modalView(modal, current(), { ...actions, close }, signal);
    parent.append(view.element);
    release?.();
    release = trapFocus(view.content);
    view.content.focus({ preventScroll: true });
  };
  const notification = wording(
    "div",
    text.notification,
    "hs-eu-policy-wording"
  );
  const inner = node(
    "div",
    { id: "hs-eu-cookie-confirmation-inner" },
    node(
      "div",
      { id: "hs-eu-header-container" },
      control({
        className: "hs-close-button",
        id: "hs-eu-close-button",
        label: "Dismiss cookie banner",
        press: actions.close,
      })
    ),
    notification,
    hasRefusal &&
      text.disclaimer &&
      wording("p", text.disclaimer, "hs-eu-cookie-disclaimer"),
    node(
      "div",
      { id: "hs-eu-cookie-confirmation-buttons-area" },
      node(
        "div",
        { id: "hs-eu-confirmation-button-group" },
        withChoices.has(setting.policy) &&
          control({
            html: modal?.open ?? "",
            id: "hs-eu-cookie-settings-button",
            label: modal?.open,
            press: openModal,
          }),
        node(
          "div",
          { id: "hs-eu-opt-in-buttons" },
          control({
            html: text.accept,
            id: "hs-eu-confirmation-button",
            label: text.accept,
            press: actions.acceptAll,
          }),
          hasRefusal &&
            control({
              html: text.decline,
              id: "hs-eu-decline-button",
              label: text.decline,
              press: actions.declineAll,
            })
        )
      )
    )
  );
  banner.append(inner);
  const parent = place(banner, options);
  listen();
  return parent;
};
