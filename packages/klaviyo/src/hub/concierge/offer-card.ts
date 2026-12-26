import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { numberOf, textOf } from "@ownside/core/values";

import { shownVariant } from "../../recommendations/products.js";
import type { Product, Variant } from "../../recommendations/products.js";
import type { Hub } from "../context.js";
import { buildHeart, linkTo } from "../goods.js";
import { box, button, paragraph, picture } from "../parts.js";
import { createSelect } from "../select.js";
import { listQuestions } from "../variants.js";

const place = "Concierge";
const doneTime = 2000;
const newTab = { rel: "noopener", target: "_blank" };

const buildPrices = (hub: Hub, { currency, data, price }: Variant) => {
  const before = numberOf(data.compareAtPrice);
  const isReduced =
    before !== undefined && Boolean(price) && before > Number(price);
  return box(
    "k-row k-gap-8 k-wrap",
    paragraph("normal", hub.formatMoney(price, currency), {
      className: "kl-hub-price",
    }),
    isReduced
      ? paragraph("tiny", hub.formatMoney(before, currency), {
          className: "kl-hub-compare-at-price k-struck k-secondary",
        })
      : undefined
  );
};

/** A product that Adaptive Search found. */
export const buildOfferCard = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  searchId: string
) => {
  const { events, reporter, say, session, settings, shop } = hub;
  const { variants } = product;
  const target = product.link && shop.productLink(product.link);
  let variant = shownVariant(product);

  const facts = (): Fields => ({
    "Image URL": textOf(variant?.data.imageUrl) || product.image,
    "Product ID": product.id,
    "Product Name": product.name,
    "Product URL": product.link,
    "Search ID": searchId,
    "Variant ID": variant?.id,
    "Variant Name": variant?.data.title,
    ...(variant?.price === undefined || variant.price === null
      ? undefined
      : { $value: Number(variant.price) }),
  });
  const noteVisit = () =>
    reporter.trackSearch("Adaptive Search Clicked Product", facts());

  const add = async (chosen: Variant) => {
    const isShown = await shop.add(
      [{ article: product.id, id: chosen.id, quantity: 1 }],
      false
    );
    events.send({
      isShown,
      lines: [{ quantity: 1, variantId: chosen.id }],
      type: "cart-added",
    });
    hub.toast(
      say("customerHub.concierge.addedToCartToast_Wq4Hn", {
        product: product.name,
      }),
      {
        action:
          settings.store === "shopify"
            ? {
                onClick: () => {
                  window.open(shop.cartLink, newTab.target, newTab.rel);
                },
                text: say("customerHub.concierge.viewCart_Pd4Xn"),
              }
            : undefined,
        icon: "good",
      }
    );
    reporter.trackSearch("Adaptive Search Clicked Add to Cart", facts());
  };

  const drawButton = () => {
    if (!settings.sells || !shop.hasCart || !variant) {
      return;
    }
    const text = say("customerHub.concierge.addToCart_Mf2Zj");
    const look = { isFull: true, size: "small" } as const;
    if (
      product.data.requiresPdpSelection === true ||
      listQuestions(product, settings.data.lineItemFields).length > 0
    ) {
      const node = button(text, { ...look, href: target, onClick: noteVisit });
      node.setAttribute("rel", newTab.rel);
      node.setAttribute("target", newTab.target);
      return node;
    }
    const chosen = variant;
    const problem = box("k-contents");
    const node = button(
      chosen.isAvailable ? text : say("customerHub.concierge.soldOut_Hv4Nc"),
      { ...look, disabled: !chosen.isAvailable }
    );
    const words = node.querySelector("span");
    const write = (label: string) => {
      if (words) {
        words.textContent = label;
      }
    };
    let isBusy = false;
    let rest: (() => void) | undefined;
    node.addEventListener("click", async () => {
      if (isBusy) {
        return;
      }
      isBusy = true;
      rest?.();
      write(text);
      problem.replaceChildren();
      node.setAttribute("aria-busy", "true");
      try {
        await add(chosen);
        write(say("customerHub.concierge.addedToCart_Ks7Pt"));
        rest = later(signal, doneTime, () => write(text));
      } catch {
        const note = paragraph(
          "tiny",
          say("customerHub.concierge.addToCartFailed_Ct5Vx"),
          { className: "k-negative" }
        );
        note.setAttribute("role", "alert");
        problem.replaceChildren(note);
      }
      isBusy = false;
      node.removeAttribute("aria-busy");
    });
    return box("k-guide-buy", node, problem);
  };

  const image = box("k-guide-image");
  const price = box("k-contents");
  const action = box("k-contents");
  const draw = () => {
    const isMarkable =
      settings.isPersonal && !settings.isChatOnly(session.standing);
    const heart = isMarkable
      ? buildHeart(hub, signal, product, {
          asks: false,
          className: "k-guide-heart",
          isQuiet: true,
          place,
          variant,
        })
      : undefined;
    image.replaceChildren(
      linkTo(
        target,
        [
          picture(
            textOf(variant?.data.imageUrl) || product.image,
            "",
            "k-guide-picture"
          ),
        ],
        { ...newTab, tabindex: -1 },
        noteVisit
      ),
      ...(heart ? [heart] : [])
    );
    price.replaceChildren(...(variant ? [buildPrices(hub, variant)] : []));
    const buy = drawButton();
    action.replaceChildren(...(buy ? [buy] : []));
  };
  draw();
  const choice =
    variants.length > 1
      ? createSelect(signal, {
          label: say("customerHub.concierge.variantLabel_Rq9Ty", {
            product: product.name,
          }),
          onChange: (id) => {
            variant = variants.find((item) => item.id === id) ?? variant;
            draw();
          },
          options: variants.map(({ id, isAvailable, title }) => ({
            text: isAvailable
              ? title
              : say("customerHub.concierge.variantSoldOut_Lz6Wm", {
                  variant: title,
                }),
            value: id,
          })),
          value: variant?.id ?? "",
        })
      : undefined;
  return box(
    "k-guide-card",
    image,
    box(
      "k-guide-details",
      paragraph(
        "normal",
        linkTo(
          target,
          [product.name],
          { class: "kl-hub-link k-quiet", ...newTab },
          noteVisit
        ),
        { className: "k-clamp k-one" }
      ),
      price,
      choice && box("k-guide-choice", choice)
    ),
    action
  );
};
