import type { Fields, Value } from "@ownside/core/values";

import { whenParsed } from "./dom.js";
import { selectorPath } from "./selector-path.js";

const clickable = [
  ...["submit", "reset", "button", "image"].map(
    (type) => `input[type=${type}]`
  ),
  "a,button,summary",
  ...["button", "link", "menuitem", "option", "tab"].map(
    (role) => `[role=${role}]`
  ),
].join(",");
const landmarks = ["nav", "header", "footer", "aside"];
const menus = ["navigation", "menubar", "menu"];
const navigation = [
  ...landmarks,
  ...menus.map((role) => `[role="${role}"]`),
  ...["navbar", "sidebar", ...landmarks, ...menus].map(
    (term) => `[class*="${term}"],[id*="${term}"]`
  ),
].join(",");

/** Properties that only some elements have. */
interface Named {
  alt?: Value;
  dataset?: DOMStringMap;
  href?: Value | SVGAnimatedString;
  innerText?: Value;
  name?: Value;
  placeholder?: Value;
  src?: Value;
  title?: Value;
  type?: Value;
}
const labelOf = (element: Element) => {
  const named: Element & Named = element;
  const { dataset } = named;
  const candidates: (Value | false)[] = [
    // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- HubSpot reports the text that the visitor sees.
    String(named.innerText ?? "").trim(),
    named.alt,
    named.title,
    named.placeholder,
    named.ariaPlaceholder,
    named.ariaLabel,
    named.name,
    named.type,
    dataset?.label,
    dataset?.title,
    dataset?.text,
    named.nodeName === "title" && named.textContent,
    named.classList.value,
  ];
  return String(candidates.find(Boolean) ?? "").trim();
};
const textOfElement = (element: Element): string => {
  const text = labelOf(element);
  if (!text && element.firstElementChild) {
    return textOfElement(element.firstElementChild);
  }
  const { src }: Element & Named = element;
  const file = element.tagName === "IMG" ? String(src).split(/[#?]/u)[0] : "";
  return (text || (file?.split("/").at(-1) ?? "")).slice(0, 100);
};
const addressOf = (element: Element) => {
  const { href, src }: Element & Named = element;
  const address = href || src;
  return address ? String(address) : undefined;
};
/** The module of a HubSpot page that contains the element. */
export const moduleOf = (element: Element) => {
  const wrapper = element.parentElement?.closest('[id*="hs_cos_wrapper_"]');
  return wrapper
    ? wrapper.id.replaceAll(/^hs_cos_wrapper_|_$/gu, "")
    : undefined;
};
const pointOf = (event: Event) => {
  if (event instanceof MouseEvent) {
    return {
      hs_key_alt: event.altKey,
      hs_key_ctrl: event.ctrlKey,
      hs_key_meta: event.metaKey,
      hs_key_shift: event.shiftKey,
      hs_mouse_x_coordinate: event.clientX,
      hs_mouse_y_coordinate: event.clientY,
      hs_offset_x: event.offsetX,
      hs_offset_y: event.offsetY,
    };
  }
  if ("TouchEvent" in window && event instanceof TouchEvent) {
    return {
      hs_key_alt: event.altKey,
      hs_key_ctrl: event.ctrlKey,
      hs_key_meta: event.metaKey,
      hs_key_shift: event.shiftKey,
      hs_mouse_x_coordinate: event.touches[0]?.clientX,
      hs_mouse_y_coordinate: event.touches[0]?.clientY,
      hs_offset_x: 0,
      hs_offset_y: 0,
    };
  }
  return {};
};

/** Report the first press of every link and button. */
export const followClicks = (
  signal: AbortSignal,
  report: (properties: Fields) => void
) => {
  const isTouch = matchMedia("(pointer: coarse)").matches;
  const type = isTouch ? "touchstart" : "mousedown";
  const seen = new Set<string>();
  const watched = new WeakMap<Element, AbortController>();
  const visibility = new WeakMap<Element, boolean>();
  const press = (event: Event) => {
    const element = event.currentTarget;
    if (!(element instanceof Element)) {
      return;
    }
    const selector = selectorPath(element);
    if (seen.has(selector)) {
      return;
    }
    seen.add(selector);
    report({
      hs_document_height: document.body.clientHeight,
      hs_document_width: document.body.clientWidth,
      hs_element_class: element.classList.value,
      hs_element_id: element.id,
      hs_element_text: textOfElement(element),
      hs_element_visible: visibility.get(element),
      hs_is_navigation: element.closest(navigation) !== null,
      hs_link_href: addressOf(element),
      hs_parent_module_id: moduleOf(element),
      hs_screen_height: screen.height,
      hs_screen_width: screen.width,
      hs_scroll_x_coordinate: scrollX,
      hs_scroll_y_coordinate: scrollY,
      hs_selector: selector,
      hs_tag_name: element.tagName,
      hs_touch_screen: isTouch,
      hs_viewport_height: innerHeight,
      hs_viewport_width: innerWidth,
      ...pointOf(event),
    });
    watched.get(element)?.abort();
  };
  const watch = (root: Element) => {
    const found = [...root.querySelectorAll(clickable)];
    if (root.matches(clickable)) {
      found.push(root);
    }
    for (const element of found) {
      if (!watched.has(element)) {
        const own = new AbortController();
        watched.set(element, own);
        element.addEventListener(type, press, {
          capture: true,
          signal: AbortSignal.any([own.signal, signal]),
        });
      }
    }
  };
  whenParsed(signal, () => {
    watch(document.body);
    const observer = new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const added of addedNodes) {
          if (added instanceof Element) {
            watch(added);
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
    for (const element of document.body.querySelectorAll(clickable)) {
      visibility.set(
        element,
        element.checkVisibility({
          contentVisibilityAuto: true,
          opacityProperty: true,
          visibilityProperty: true,
        })
      );
    }
  });
};
