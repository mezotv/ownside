import type { Fields, Value } from "@ownside/core/values";
import { compact, fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import { paths } from "./app.js";
import type { App } from "./app.js";
import { escapeHtml, metadataOf, money } from "./content.js";
import type { StoredMessage } from "./content.js";
import { button } from "./controls.js";
import { addToCart } from "./product-cart.js";
import {
  describes,
  readProducts,
  traitsOf,
  variantsOf,
  withDetails,
} from "./product-data.js";
import type { Product } from "./product-data.js";
import { openProductDrawer } from "./product-drawer.js";
import { createPicker } from "./product-picker.js";
import { say } from "./sending.js";
import { openSheet } from "./sheet.js";
import { shopPage } from "./shop-page.js";
import { trackAddress } from "./short-link.js";
import type { StoreData } from "./store-data.js";

const finishTime = 3000;
const errorTime = 3000;

type Kind = "ai-agent" | "campaign" | "conversation";
interface Shown {
  details: Fields | undefined;
  product: Product;
}
interface CampaignPlace {
  /** What every event says about the campaign. */
  describe: () => Fields;
  node: () => Element | null | undefined;
}

/** Count a click on a short link without leaving the page. */
const countClick = async (address: Value, signal: AbortSignal) => {
  const target = trackAddress(address);
  if (!target) {
    return;
  }
  try {
    await fetch(target, {
      credentials: "omit",
      keepalive: true,
      method: "POST",
      signal,
    });
  } catch {
    // A click that was not counted changes nothing for the visitor.
  }
};

/** The price as text, unless it depends on a choice. */
const priceOf = ({ details, product }: Shown, language: string) => {
  if (traitsOf(details).hidesPrice || !product.price) {
    return "";
  }
  const { compare_at_price: before, currency, price } = product;
  const text = money(price, currency, language) ?? "";
  return (numberOf(before) ?? 0) > (numberOf(price) ?? 0)
    ? `${text} (was ${money(before, currency, language) ?? ""})`
    : text;
};
const needsChoice = ({ details }: Shown) => {
  const { hasOptions, hasSubscription } = traitsOf(details);
  return hasOptions || hasSubscription;
};

const readReference = (message: StoredMessage): Product | undefined => {
  const { id, title, url } = fieldsOf(metadataOf(message).productReference);
  const number = numberOf(id);
  return number && textOf(title) ? { id: number, title, url } : undefined;
};

/** Go to a product. The address comes with a message, so it has to be one of a page. */
export const openProductPage = (
  { settings, signal }: Pick<App, "settings" | "signal">,
  { tracking_url: short, url }: Product
) => {
  const address = textOf(short) ?? textOf(url);
  if (!address || !safeLink(address) || signal.aborted) {
    return;
  }
  if (settings.linksInNewPage === undefined) {
    window.open(address);
  } else if (settings.linksInNewPage) {
    window.open(address, "_blank", "noopener,noreferrer");
  } else {
    window.open(address, "_top");
  }
};

/** Products in messages and campaigns, with their way into the cart. */
export const createProducts = (current: () => App, store: StoreData) => {
  const drawn = new Map<string, HTMLElement>();
  /** Buttons for similar products follow the state of the conversation. */
  const similars = new Set<HTMLButtonElement>();
  const sells = () => store.isStorefront && current().features.sales();
  const hidesCart = () =>
    current().account.flag("linear.AIEXP-8613.hide-add-to-cart");
  const load = async (product: Product): Promise<Shown> => {
    const { account } = current();
    const url = textOf(product.url);
    const details =
      url && sells() ? await store.product(url, product.id) : undefined;
    const own = details?.id === product.id ? details : undefined;
    return {
      details: own,
      product: withDetails(
        product,
        own,
        shopPage().currency?.active,
        !account.flag("shopify-storefront-product-fallback")
      ),
    };
  };
  const canAdd = ({ details, product }: Shown) =>
    sells() && !hidesCart() && describes(details, product);
  const cardStep = (kind: Kind, step: string, { id }: Product) =>
    current().track(`${kind}-product-card-${step}`, {
      metadata: { products: [{ id: String(id) }] },
    });
  const openPage = (product: Product) => openProductPage(current(), product);

  /** Ask for a variant or a subscription before the product goes in the cart. */
  const openOptions = (
    { details, product }: Shown,
    parent: Element | null | undefined,
    onAdd: () => void
  ) => {
    const app = current();
    const { texts } = app;
    const title = textOf(product.title) ?? "product";
    if (!details) {
      return;
    }
    const sheet = openSheet({
      closeLabel: texts.app("close"),
      label: `Add ${title} to cart`,
      parent,
    });
    const price = element("strong");
    const alert = element("p", { class: "problem", role: "alert" });
    const add = element(
      "button",
      { class: "primary", type: "button" },
      texts.app("addToCartButtonLabel")
    );
    const picker = createPicker({
      app,
      currency: textOf(product.currency),
      details,
    });
    const redraw = () => {
      price.replaceChildren(picker.price());
      add.disabled = !picker.canAdd;
    };
    const put = async () => {
      add.disabled = true;
      onAdd();
      const error = await addToCart(app, store, {
        plan: picker.plan,
        product,
        variant: picker.variant,
      });
      if (error) {
        alert.textContent = error;
        redraw();
      } else {
        sheet.close();
      }
    };
    add.addEventListener("click", () => {
      void put();
    });
    picker.node.addEventListener("change", redraw);
    redraw();
    sheet.body.append(
      picker.node,
      element(
        "div",
        { class: "drawer-head" },
        element("span", {}, `${texts.app("totalPriceLabel")} `, price),
        add
      ),
      alert
    );
  };

  const isAssisted = () => {
    const { assistant, features } = current();
    return features.assistant() && assistant.isRunning;
  };
  const kindNow = (): Kind => (isAssisted() ? "ai-agent" : "conversation");
  const describeHere = (product: Product): Fields =>
    compact({
      origin: "conversation",
      product,
      source: isAssisted() ? "ai-agent" : (textOf(product.source) ?? undefined),
    });
  const offersSimilar = () => {
    const { account, assistant } = current();
    return (
      account.flag("ai-shopping-assistant-more-like-this") &&
      account.agent.moreLikeThis &&
      isAssisted() &&
      !assistant.isHandedOver
    );
  };
  const updateSimilars = () => {
    const isOffered = offersSimilar();
    const { isWaiting } = current().assistant;
    for (const similar of similars) {
      similar.hidden = !isOffered;
      similar.disabled = isWaiting;
    }
  };
  const askSimilar = ({
    featured_image: picture,
    id,
    title,
    url,
    variant_id: variant,
  }: Product) => {
    const app = current();
    if (app.assistant.isWaiting) {
      return;
    }
    const text = `More like ${textOf(title) ?? ""}`;
    say(app, {
      html: escapeHtml(text),
      metadata: {
        locale: app.texts.language,
        productReference: compact({
          featureImageUrl: picture ?? undefined,
          id,
          title,
          url: url ?? "",
          variantId: variant ?? undefined,
        }),
        similarProductsSearch: {
          productId: String(id),
          variantId: String(variant ?? ""),
        },
      },
      text,
    });
  };
  /** The account shows products inside the conversation, and it is open now. */
  const offersDrawer = () => {
    const { account, chat, path } = current();
    return (
      sells() &&
      account.flag("chat-client-ui-product-details-drawer") &&
      path === paths.chat &&
      chat.isOpen &&
      !hidesCart()
    );
  };
  const openDetails = (product: Product, details: Fields | undefined) => {
    const app = current();
    if (!offersDrawer() || !describes(details, product)) {
      openPage(product);
      return;
    }
    void countClick(product.tracking_url, app.signal);
    const { parentElement: scroller } = app.chat.messages.element;
    openProductDrawer({
      app,
      currency: textOf(product.currency),
      kind: kindNow(),
      onAsk: (text, metadata) =>
        say(app, { html: escapeHtml(text), metadata, text }),
      onSimilar: offersSimilar() ? () => askSimilar(product) : undefined,
      parent: scroller?.parentElement,
      product,
      store,
    });
  };

  const drawInConversation = (shown: Shown, position: string) => {
    const { details, product } = shown;
    const app = current();
    const title = textOf(product.title) ?? "";
    const price = priceOf(shown, app.texts.language);
    const picture = textOf(product.featured_image);
    const open = element(
      "button",
      {
        "aria-label": [title, price].filter(Boolean).join(", "),
        class: "product",
        type: "button",
      },
      picture
        ? element("img", { alt: "", loading: "lazy", src: picture })
        : element("span", { class: "hint" }, app.texts.app("noImageAvailable")),
      element("strong", {}, title),
      price ? element("span", {}, price) : undefined
    );
    open.addEventListener("click", () => {
      app.track("chat-product-clicked", describeHere(product));
      openDetails(product, details);
      cardStep(kindNow(), "clicked", product);
    });
    const noteAdd = () =>
      app.track("chat-product-add-to-cart", describeHere(product));
    const put = async (add: HTMLButtonElement) => {
      add.disabled = true;
      noteAdd();
      const error = await addToCart(app, store, {
        product,
        variant: details && variantsOf(details)[0],
      });
      add.disabled = false;
      if (error) {
        app.notify(error, errorTime);
      } else {
        cardStep(kindNow(), "add-to-cart-clicked", product);
      }
    };
    const add = button(
      app.texts.app("addToCartButtonLabel"),
      "secondary",
      () => {
        if (needsChoice(shown)) {
          const { parentElement: scroller } = app.chat.messages.element;
          openOptions(shown, scroller?.parentElement, noteAdd);
        } else {
          void put(add);
        }
      },
      `add ${title} to the cart`
    );
    const similar = button(
      app.texts.app("moreLikeThis"),
      "secondary",
      () => askSimilar(product),
      `show products similar to ${title}`
    );
    similars.add(similar);
    updateSimilars();
    return element(
      "div",
      { "aria-label": position || undefined, class: "card", role: "group" },
      open,
      canAdd(shown) ? add : undefined,
      similar
    );
  };

  /** The visitor clicked a product of a campaign. It always leads to its page. */
  const drawInCampaign = (shown: Shown, place: CampaignPlace) => {
    const { details, product } = shown;
    const app = current();
    const { texts } = app;
    const about = () =>
      compact({
        ...place.describe(),
        origin: "campaign",
        product,
        source: product.source,
      });
    const open = () => {
      app.track("chat-product-clicked", about());
      openPage(product);
      cardStep("campaign", "clicked", product);
    };
    const noteAdd = () => app.track("chat-product-add-to-cart", about());
    let isAdded = false;
    const put = async (add: HTMLButtonElement) => {
      add.disabled = true;
      add.textContent = texts.app("addingToCartButtonLabel");
      noteAdd();
      const error = await addToCart(app, store, {
        product,
        variant: details && variantsOf(details)[0],
      });
      if (error) {
        add.textContent = error;
        return;
      }
      add.textContent = texts.app("addToCartButtonLabel");
      cardStep("campaign", "add-to-cart-clicked", product);
      setTimeout(() => {
        isAdded = true;
        add.disabled = false;
        add.textContent = texts.app("goToCheckoutButtonLabel");
      }, finishTime);
    };
    const press = (add: HTMLButtonElement) => {
      if (needsChoice(shown)) {
        openOptions(shown, place.node(), noteAdd);
      } else if (isAdded) {
        window.location.assign("/checkout");
      } else {
        void put(add);
      }
    };
    const action = canAdd(shown)
      ? button(texts.app("addToCartButtonLabel"), "primary", () =>
          press(action)
        )
      : button(texts.app("showDetailsButtonLabel"), "primary", open);
    const title = textOf(product.title) ?? "";
    const price = priceOf(shown, app.texts.language);
    const picture = textOf(product.featured_image);
    const face = element(
      "button",
      { "aria-label": title, class: "product", type: "button" },
      picture ? element("img", { alt: "", src: picture }) : undefined,
      element("strong", {}, title),
      price ? element("span", {}, price) : undefined
    );
    face.addEventListener("click", open);
    return element("div", { class: "card" }, face, action);
  };

  const fill = async (
    node: Element,
    products: readonly Product[],
    drawCard: (shown: Shown, position: string) => Element,
    isWanted: (shown: Shown) => boolean = () => true
  ) => {
    const loaded = await Promise.all(products.map(load));
    const shown = loaded.filter(isWanted);
    node.replaceChildren(
      ...shown.map((entry, index) =>
        drawCard(
          entry,
          shown.length > 1 ? `Product ${index + 1} of ${shown.length}` : ""
        )
      )
    );
  };

  return {
    /** Products of one campaign, one beside the other. */
    drawCampaign(attachments: Value, place: CampaignPlace) {
      const products = readProducts(attachments);
      if (products.length === 0) {
        return;
      }
      const node = element("div", { class: "cards" });
      void fill(
        node,
        products,
        (shown) => drawInCampaign(shown, place),
        // A single product always shows, also when it is sold out.
        ({ details }) => products.length === 1 || details?.available !== false
      );
      return node;
    },
    /** Products of one message. The element stays the same when the list redraws. */
    drawMessage({ content, id }: StoredMessage) {
      const products = readProducts(content.attachments);
      if (products.length === 0) {
        return;
      }
      const known = drawn.get(id);
      if (known) {
        return known;
      }
      const node = element("div", { class: "cards" });
      drawn.set(id, node);
      const place = async () => {
        await fill(node, products, drawInConversation);
        const { messages } = current().chat;
        if (messages.messages.at(-1)?.id === id) {
          messages.scrollToEnd();
        }
      };
      void place();
      return node;
    },
    pagesOf: store.productPages,
    /**
     * Whether the link is the card of the product that a message is about. Opens the
     * product then. Links in the text of the message keep their own address.
     */
    pressReference(link: Element) {
      const node = link
        .closest(".card")
        ?.closest<HTMLElement>("[data-id]:has(>.cards>.card)");
      const message = current().conversation.list.find(
        ({ id }) => id === node?.dataset.id
      );
      const reference = message && readReference(message);
      if (!reference || link.getAttribute("href") !== textOf(reference.url)) {
        return false;
      }
      const open = async () => {
        const { details } = await load(reference);
        openDetails(reference, details);
      };
      if (offersDrawer()) {
        void open();
      } else {
        // Browsers block a new tab that opens long after the press.
        openPage(reference);
      }
      return true;
    },
    /** Follow the conversation, and count the products that the visitor sees. */
    update(messages: readonly StoredMessage[]) {
      updateSimilars();
      for (const { content, id } of messages) {
        const products = readProducts(content.attachments);
        if (products.length > 0) {
          current().sight.products(
            id,
            `${kindNow()}-product-recommendations-seen`,
            products.map(({ id: product }) => String(product))
          );
        }
      }
    },
  };
};
export type Products = ReturnType<typeof createProducts>;
