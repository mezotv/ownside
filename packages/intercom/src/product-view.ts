import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeMedia } from "@ownside/widget/urls";

import { itemFacts, optionsOf, variantId, variantOf } from "./carousel.js";
import type { Carousel, Selection } from "./carousel.js";
import { idOf, rowsOf } from "./data.js";
import type { Route, Services } from "./services.js";
import { button, content } from "./ui.js";

const place = ["messenger", "in_conversation"] as const;
export type ProductRoute = Extract<Route, { view: "product" }>;

/** The options of the variant that the bot showed. */
const firstSelection = (item: Fields): Selection => {
  const variants = rowsOf(item.variants);
  const shown =
    variants.find(({ id }) => id === item.selected_variant_id) ?? variants[0];
  return Object.fromEntries(
    optionsOf(item).map(({ name, values }) => {
      const value = textOf(fieldsOf(shown?.options)[name]);
      return [
        name,
        value && values.includes(value) ? value : (values[0] ?? ""),
      ];
    })
  );
};

const variantFacts = (id: string | undefined): Fields => ({
  variant_id: id,
  variant_known: Boolean(id),
});

/** Details of one product that a bot showed. */
export const createProductView = (
  { labels, metrics, openLink, session }: Services,
  carousel: Carousel,
  /** Go back to the conversation. */
  back: () => void
) => {
  let open: ProductRoute | undefined;
  let acted = false;

  const draw = (route: ProductRoute) => {
    const { conversation, item, part } = route;
    open = route;
    acted = false;
    const facts: Fields = { conversation_id: conversation, ...itemFacts(item) };
    const report = (action: string, name: string, extra: Fields = {}) =>
      metrics.add([action, `carousel_product_page${name}`, ...place], {
        ...facts,
        ...extra,
      });
    let selection = firstSelection(item);

    const price = element("p", { role: "status" });
    const buy = button(
      labels.addToCart,
      () => {
        acted = true;
        report(
          "clicked",
          "_add_to_cart",
          variantFacts(variantId(item, selection))
        );
        void carousel.buy(conversation, {
          item,
          origin: "product_page",
          part,
          selection,
        });
        back();
      },
      "primary"
    );
    const showVariant = () => {
      const variant = variantOf(item, selection);
      const source = variant ?? item;
      price.textContent = labels.productFacts({
        before: textOf(source.compare_at_price),
        price: textOf(variant?.price) ?? textOf(item.subtitle),
        rating: idOf(fieldsOf(item.rating).value),
        reviews: 0,
      });
      buy.disabled = variant?.in_stock === false;
    };
    const chooser = ({ name, values }: { name: string; values: string[] }) => {
      const choices = values.map((value) => {
        const node = button(value, () => {
          selection = { ...selection, [name]: value };
          for (const other of choices) {
            other.setAttribute("aria-pressed", String(other === node));
          }
          showVariant();
          const variant = variantOf(item, selection);
          report("selected", "_variant", {
            ...variantFacts(textOf(variant?.id)),
            option_name: name,
            option_value: value,
          });
        });
        node.setAttribute("aria-pressed", String(selection[name] === value));
        return node;
      });
      return element(
        "div",
        { "aria-label": name, class: "choices", role: "group" },
        ...choices
      );
    };

    const title = textOf(item.title) ?? "";
    const gallery = element("div", { class: "gallery" });
    const showPictures = (urls: readonly string[]) =>
      gallery.replaceChildren(
        ...urls.flatMap((url) => {
          const src = safeMedia(url);
          return src ? [element("img", { alt: title, src })] : [];
        })
      );
    const insight = element("ul", { class: "insight", hidden: true });
    const details = element("div");
    const loadPictures = async () => {
      const urls = await carousel.picturesOf(conversation, part, item);
      if (urls.length) {
        showPictures(urls);
      }
    };
    const loadInsight = async () => {
      const answer = await session.read(
        `/conversations/${conversation}/product_insight`,
        { carousel_part_id: part, product_id: item.product_id ?? item.id }
      );
      const known = rowsOf(fieldsOf(answer?.product_insight).facts);
      if (known.length && open === route) {
        insight.hidden = false;
        insight.append(
          ...known.map(({ text }) => element("li", {}, textOf(text)))
        );
        report("shown", "_insight", { fact_count: known.length });
      }
    };
    const loadDetails = async () => {
      const answer = await session.read("/ecommerce/carousel/description", {
        conversation_id: conversation,
        part_id: part,
        product_id: item.product_id ?? item.id,
      });
      if (answer?.product_description) {
        details.replaceChildren(content(answer.product_description));
      }
    };

    const first = textOf(item.image);
    showPictures(first ? [first] : []);
    showVariant();
    report("viewed", "");
    void loadInsight();
    void loadDetails();
    void loadPictures();
    const url = textOf(item.url);
    return [
      gallery,
      element("h3", {}, title),
      price,
      ...optionsOf(item).map(chooser),
      insight,
      details,
      element(
        "div",
        { class: "inline" },
        item.add_to_cart_enabled === true ? buy : null,
        url
          ? button(labels.viewInStore, () => {
              acted = true;
              report("clicked", "_view_on_store");
              openLink(url);
            })
          : null
      ),
    ];
  };

  return {
    draw,
    get isOpen() {
      return open !== undefined;
    },
    /** The visitor moved away. */
    leave() {
      if (open && !acted) {
        metrics.add(
          ["clicked", "carousel_product_page_back_without_action", ...place],
          { conversation_id: open.conversation, ...itemFacts(open.item) }
        );
      }
      open = undefined;
    },
  };
};
