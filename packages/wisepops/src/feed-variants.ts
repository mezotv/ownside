import { element } from "@ownside/widget/dom";
import { deepActiveElement, focusableIn } from "@ownside/widget/focus";

import type { Product, Variant } from "./feed-model.js";
import { button, formatPrice, picture, symbolButton } from "./feed-parts.js";

const titleId = "wisp-variant-modal-title";
interface Options {
  addLabel: string;
  onSelect: (variant: Variant) => void;
  /** The button that gets the focus back. */
  opener: HTMLElement;
  product: Product;
}

/** Let the visitor choose a size or a color before the product goes to the cart. */
export const openVariants = (
  parent: HTMLElement,
  { addLabel, onSelect, opener, product }: Options
) => {
  const modal = element("div", { class: "variant-modal" });
  const close = () => {
    modal.remove();
    if (opener.isConnected) {
      opener.focus();
    }
  };
  const items = product.variants.map((variant) => {
    const { available, image = product.image, price, title } = variant;
    const text = price && formatPrice(price);
    return element(
      "li",
      {
        class: `variant-modal__item${available ? "" : " variant-modal__item--disabled"}`,
      },
      image
        ? picture("variant-modal__item-image", image, "")
        : element("div", { class: "variant-modal__item-image-placeholder" }),
      element("span", { class: "variant-modal__item-title" }, title),
      element(
        "div",
        { class: "variant-modal__item-button" },
        button(
          text ?? "Add",
          {
            disabled: !available,
            label: available
              ? [addLabel, title, text].filter(Boolean).join(", ")
              : `Out of stock, ${title}`,
          },
          () => {
            onSelect(variant);
            close();
          }
        )
      )
    );
  });
  const dialog = element(
    "div",
    {
      "aria-labelledby": titleId,
      "aria-modal": "true",
      class: "variant-modal__content",
      role: "dialog",
      tabindex: -1,
    },
    element(
      "div",
      { class: "variant-modal__header" },
      element(
        "h3",
        { class: "variant-modal__title", id: titleId },
        "Select variant"
      ),
      symbolButton(
        "cross",
        { className: "variant-modal__close", label: "Close" },
        close
      )
    ),
    element("ul", { class: "variant-modal__list" }, ...items)
  );
  const overlay = element("div", { class: "variant-modal__overlay" });
  modal.append(overlay, dialog);
  overlay.addEventListener("click", close);
  dialog.addEventListener("keydown", (event) => {
    const { altKey, ctrlKey, key, shiftKey } = event;
    if (key === "Escape" && !(altKey || ctrlKey || shiftKey)) {
      event.preventDefault();
      close();
      return;
    }
    if (key !== "Tab") {
      return;
    }
    const nodes = focusableIn(dialog);
    const [first, last] = [nodes[0], nodes.at(-1)];
    const active = deepActiveElement();
    if (shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last?.focus();
    } else if (!shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  });
  parent.append(modal);
  requestAnimationFrame(() => {
    modal.classList.add("variant-modal--visible");
    dialog.focus();
  });
};
