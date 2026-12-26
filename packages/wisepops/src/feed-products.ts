import { listOf, parseValue } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import { createDelay } from "./delay.js";
import type { FeedActions } from "./feed-actions.js";
import { addToCart } from "./feed-cart.js";
import { shortId, shownVariant } from "./feed-model.js";
import type {
  FeedNotification,
  Product,
  ProductsContent,
  Variant,
} from "./feed-model.js";
import {
  button,
  formatPrice,
  openLink,
  picture,
  plainText,
  rich,
  symbolButton,
} from "./feed-parts.js";
import { countedTitle } from "./feed-teaser.js";
import { openVariants } from "./feed-variants.js";

export const detailTitleId = "wisp-detail-title";
export const visitedName = "wisepops-clicked-products";
const visible = 0.5;
const messageTime = 3000;
const addText = "Add to cart";

const visited = () =>
  listOf(parseValue(sessionStorage.getItem(visitedName))).map(String);
export const backButton = ({ back }: FeedActions) =>
  symbolButton(
    "back",
    { className: "back-button", label: "Go back to notifications list" },
    back
  );
const priceOf = (product: Product, variant: Variant | undefined) => {
  const price = variant?.price ?? product.price;
  const before = variant?.compareAt;
  const cheaper = before && Number(before.amount) > Number(price.amount);
  return element(
    "div",
    { class: "product-card__price" },
    element(
      "span",
      {
        class: `product-card__current-price${cheaper ? " product-card__current-price--discounted" : ""}`,
      },
      formatPrice(price)
    ),
    cheaper
      ? element(
          "span",
          { class: "product-card__compare-price" },
          formatPrice({ ...before, currency: price.currency })
        )
      : null
  );
};

/** Draw the products that the service recommends to this visitor. */
export const productsDetail = (
  notification: FeedNotification,
  content: ProductsContent,
  { actions, index }: { actions: FeedActions; index: number }
) => {
  const { network, reports, scope } = actions;
  const { products } = notification;
  const { addToCart: cart } = content;
  const addLabel = cart.button ?? addText;
  const detail = element("div", { class: "detail detail--recommendations" });
  const delay = createDelay(scope);
  let message: HTMLElement | undefined;
  const hideMessage = () => {
    message?.remove();
    message = undefined;
  };
  const showMessage = (...children: Node[]) => {
    hideMessage();
    message = element("div", { class: "detail__added-to-cart" }, ...children);
    detail.append(message);
  };
  const add = async (product: Product, variant: Variant) => {
    const failure = await addToCart(
      network,
      Math.trunc(Number(shortId(variant.id))),
      () =>
        reports.addToCart(notification, index, {
          position: products.indexOf(product),
          product,
          variant,
        })
    );
    if (failure) {
      showMessage(
        element("p", { class: "detail__added-to-cart-error" }, failure)
      );
      return;
    }
    showMessage(
      element(
        "p",
        { class: "detail__added-to-cart-message" },
        cart.title ?? "Added to cart!"
      ),
      element(
        "div",
        { class: "detail__added-to-cart-actions" },
        button(
          cart.proceed ?? "Continue shopping",
          { variant: "secondary" },
          hideMessage
        ),
        button(cart.checkout ?? "Checkout", {}, () => {
          location.href = "/checkout";
        })
      )
    );
    actions.complete(notification, index, {
      productId: product.id,
      variantId: variant.id,
    });
    actions.whenCompleted(notification);
    delay.set(hideMessage, messageTime);
  };
  const visit = (product: Product, position: number) => {
    const seen = visited();
    if (!seen.includes(product.handle)) {
      reports.visitedProduct(notification, index, { position, product });
      sessionStorage.setItem(
        visitedName,
        JSON.stringify([...seen, product.handle])
      );
    }
    if (product.link) {
      openLink(product.link, "_blank");
    }
  };
  const card = (product: Product, position: number) => {
    const variant = shownVariant(product);
    const image = variant?.image ?? product.image;
    const link = (className: string, hidden: boolean, child: Node) => {
      const node = element(
        "a",
        {
          "aria-hidden": hidden ? "true" : null,
          class: className,
          href: (product.link && safeLink(product.link) && product.link) || "#",
          tabindex: hidden ? -1 : null,
        },
        child
      );
      node.addEventListener("click", (event) => {
        event.preventDefault();
        visit(product, position);
      });
      return node;
    };
    const choose = button(
      variant && !variant.available ? "Out of stock" : addLabel,
      { disabled: !variant?.available },
      () => {
        if (product.variants.length > 1) {
          openVariants(detail, {
            addLabel,
            onSelect: (chosen) => add(product, chosen),
            opener: choose,
            product,
          });
        } else if (variant) {
          add(product, variant);
        }
      }
    );
    const label = String(product.sticker?.label ?? "");
    return element(
      "div",
      { class: "product-card" },
      element(
        "div",
        { class: "product-card__left" },
        link(
          "product-card__image-link",
          true,
          image
            ? picture("product-card__image", image, "")
            : element("div", { class: "product-card__image-placeholder" })
        )
      ),
      element(
        "div",
        { class: "product-card__right" },
        element(
          "div",
          {},
          link(
            "product-card__title-link",
            false,
            element(
              "h4",
              { class: "product-card__title" },
              plainText(product.title)
            )
          ),
          priceOf(product, variant),
          label
            ? element("span", { class: "product-card__sticker" }, label)
            : null
        ),
        cart.enabled
          ? element("div", { class: "product-card__actions" }, choose)
          : null
      )
    );
  };

  const cards = products.map(card);
  const nodes: Element[] = cards;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        const position = nodes.indexOf(target);
        const product = products[position];
        if (isIntersecting && product) {
          observer.unobserve(target);
          reports.sawProduct(notification, product, position);
        }
      }
    },
    { threshold: visible }
  );
  for (const node of cards) {
    observer.observe(node);
  }
  scope.add(() => observer.disconnect());

  const title = countedTitle(content, notification);
  const heading = rich("h3", "detail__title", title);
  heading.id = detailTitleId;
  detail.append(
    element(
      "header",
      { class: "detail__header detail__header--recommendations" },
      backButton(actions),
      element(
        "div",
        { class: "detail__header-text" },
        title ? heading : null,
        content.subtitle
          ? rich("p", "detail__subtitle", content.subtitle)
          : null
      )
    ),
    element("div", { class: "detail__products" }, ...cards)
  );
  reports.openedProducts(notification);
  return detail;
};
