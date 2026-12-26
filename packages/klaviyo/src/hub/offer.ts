import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { readProduct } from "../recommendations/products.js";
import type { Product } from "../recommendations/products.js";
import type { Hub } from "./context.js";
import { buildCartButton, buildHeart, readFully } from "./goods.js";
import { live } from "./live.js";
import { noteView } from "./pages/blocks.js";
import { box, iconButton, paragraph, picture } from "./parts.js";
import { createSelect } from "./select.js";

const place = "Add to Cart Popover";

/** The page of the store does not always say whether the visitor must choose more. */
const complete = (active: Fields, known: Fields): Product =>
  readProduct({
    ...active,
    ...(known.requiresPdpSelection === true && {
      category: active.category || known.category,
      requiresPdpSelection: true,
    }),
  });

const drawOffer = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  { onAdded, onClose }: { onAdded: () => void; onClose: () => void }
) => {
  const { formatMoney, say, settings, shop } = hub;
  const { variants } = product;
  const start =
    variants.find(({ id }) => id === shop.chosenVariant) ??
    variants.find(({ isAvailable }) => isAvailable) ??
    variants[0];
  if (!start) {
    return box("");
  }
  const close = iconButton(
    "close",
    say("customerHub.aria.label.closeDialog"),
    onClose,
    { className: "k-offer-close", size: "small" }
  );
  const content = box("k-offer");
  const draw = (id: string) => {
    const variant = variants.find((item) => item.id === id) ?? start;
    const { data } = variant;
    const heart = (className: string) =>
      settings.isPersonal
        ? buildHeart(hub, signal, product, {
            asks: false,
            className,
            isQuiet: true,
            place,
            variant,
          })
        : undefined;
    const price =
      data.priceString || formatMoney(Number(variant.price), variant.currency);
    content.replaceChildren(
      box(
        "k-offer-main",
        box(
          "k-offer-picture",
          picture(textOf(data.imageUrl) || product.image, "", "k-square"),
          heart("k-corner")
        ),
        box(
          "k-grow",
          paragraph("normal", product.name, { className: "k-clamp k-one" }),
          paragraph("normal", String(price), { className: "k-offer-price" })
        )
      ),
      variants.length > 1
        ? box(
            "k-offer-variants",
            createSelect(signal, {
              label: say("customerHub.product.actions.selectVariant"),
              onChange: draw,
              options: variants.map(({ id: value, isAvailable, title }) => ({
                text: isAvailable
                  ? title
                  : `${title} (${say("customerHub.product.actions.soldOut")})`,
                value,
              })),
              value: variant.id,
            }),
            close
          )
        : close,
      box(
        "k-offer-buttons",
        buildCartButton(hub, signal, product, {
          isChosen: true,
          isFull: true,
          isPrimary: true,
          onDone: onAdded,
          origin: { place },
          variant,
        }),
        box("k-offer-heart", heart("k-offer-heart-button"))
      )
    );
  };
  draw(start.id);
  noteView(
    { reporter: hub.reporter, signal },
    content,
    "Customer Hub Viewed Add To Cart Popover",
    {
      "Image URL": product.image,
      Product: product.data,
      "Product ID": product.id,
      "Product Name": product.name,
      "Product URL": product.link,
    }
  );
  return content;
};

/** Offer the product of the page once the visitor scrolled past its own button. */
export const buildOffer = (
  hub: Hub,
  signal: AbortSignal,
  active: Fields,
  actions: { onAdded: () => void; onClose: () => void }
) => {
  const plain = readProduct(active);
  const query =
    active.requiresPdpSelection === undefined && plain.link
      ? readFully(hub, plain)
      : undefined;
  return query
    ? live(signal, [query], (own) => [
        drawOffer(hub, own, complete(active, fieldsOf(query.data)), actions),
      ])
    : drawOffer(hub, signal, plain, actions);
};
