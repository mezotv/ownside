import type { Fields } from "@ownside/core/values";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import type { App } from "./app.js";
import { button } from "./controls.js";
import { addToCart } from "./product-cart.js";
import { galleryOf, pictureIndex } from "./product-data.js";
import type { GalleryItem, Product } from "./product-data.js";
import { createPicker } from "./product-picker.js";
import { openSheet } from "./sheet.js";
import { loadStarters, pickedMetadata } from "./starter-data.js";
import type { Starter } from "./starter-data.js";
import type { StoreData } from "./store-data.js";

const mostItems = 99;
const statusTime = 2000;
const errorTime = 3000;
const longText = 300;

const drawItem = ({ alt, picture, video }: GalleryItem) =>
  video
    ? element("video", {
        "aria-label": alt,
        controls: true,
        playsinline: true,
        poster: picture || undefined,
        preload: "none",
        src: video,
      })
    : element("img", { alt, src: picture });

interface Parts {
  show?: (next: number, from?: string) => void;
}
/** Pictures of a product, one at a time, with a larger view over the page. */
const createGallery = (
  { app, items }: { app: App; items: readonly GalleryItem[] },
  track: (step: string, details?: Fields) => void
) => {
  let index = 0;
  let isLarge = false;
  let restore: HTMLElement | undefined;
  const node = element("div", { class: "gallery" });
  const parts: Parts = {};
  const setLarge = (large: boolean) => {
    isLarge = large;
    parts.show?.(index);
    if (large) {
      node.querySelector<HTMLElement>(".large .icon")?.focus();
    } else {
      restore?.focus();
    }
  };
  const drawSteps = (from: string) =>
    items.length > 1
      ? element(
          "div",
          { class: "steps-row" },
          button(
            "‹",
            "secondary",
            () => parts.show?.(index - 1, from),
            "Previous picture"
          ),
          element("span", { class: "hint" }, `${index + 1} / ${items.length}`),
          button(
            "›",
            "secondary",
            () => parts.show?.(index + 1, from),
            "Next picture"
          )
        )
      : undefined;
  const drawLarge = (item: GalleryItem) => {
    const exit = iconButton("close", "Exit full screen");
    exit.addEventListener("click", () => setLarge(false));
    const large = element(
      "div",
      { "aria-modal": "true", class: "large", role: "dialog" },
      exit,
      drawItem(item),
      drawSteps("lightbox")
    );
    large.addEventListener("click", ({ target }) => {
      if (target === large) {
        setLarge(false);
      }
    });
    large.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (event.key === "Escape") {
        event.stopPropagation();
        setLarge(false);
      } else if (step) {
        event.preventDefault();
        parts.show?.(index + step, "lightbox");
      }
    });
    return large;
  };
  parts.show = (next, from) => {
    const item = items[next];
    if (!item) {
      if (items.length === 0) {
        node.replaceChildren(
          element("p", { class: "hint" }, app.texts.app("noImageAvailable"))
        );
      }
      return;
    }
    const isMoved = next !== index;
    index = next;
    const picture = item.video
      ? drawItem(item)
      : element(
          "button",
          { "aria-label": `Zoom ${item.alt}`.trim(), type: "button" },
          drawItem(item)
        );
    if (!item.video) {
      picture.addEventListener("click", () => {
        track("image-zoomed");
        restore = picture;
        setLarge(true);
      });
    }
    node.replaceChildren(picture);
    const steps = drawSteps("image-gallery");
    if (steps) {
      node.append(steps);
    }
    if (isLarge) {
      node.append(drawLarge(item));
      node.querySelector<HTMLElement>(".large .icon")?.focus();
    }
    if (from && isMoved) {
      track("images-swiped", { origin: from });
    }
  };
  parts.show(0);
  return { node, show: (next: number) => parts.show?.(next) };
};

/** A description that starts short when it is long. */
const drawDescription = (app: App, details: Fields) => {
  const { texts } = app;
  const value = textOf(details.description);
  if (!value) {
    return;
  }
  const text = element(
    "div",
    { class: "description", id: "product-description" },
    renderContent({ type: "html", value })
  );
  if (text.textContent.length < longText) {
    return text;
  }
  text.classList.add("clamped");
  const more = button(texts.app("readMore"), "plain", () => {
    const isClamped = text.classList.toggle("clamped");
    more.textContent = texts.app(isClamped ? "readMore" : "readLess");
    more.setAttribute("aria-expanded", String(!isClamped));
  });
  more.setAttribute("aria-controls", "product-description");
  more.setAttribute("aria-expanded", "false");
  return element("div", {}, text, more);
};

const createCounter = () => {
  let count = 1;
  const input = element("input", {
    "aria-label": "Quantity",
    inputmode: "numeric",
    max: mostItems,
    min: 1,
    type: "number",
    value: 1,
  });
  const set = (next: number) => {
    if (Number.isInteger(next)) {
      count = Math.min(Math.max(next, 1), mostItems);
      input.value = String(count);
    }
  };
  input.addEventListener("change", () => set(Number(input.value)));
  return {
    get count() {
      return count;
    },
    node: element(
      "div",
      { class: "counter" },
      button("−", "secondary", () => set(count - 1), "Decrease quantity"),
      input,
      button("+", "secondary", () => set(count + 1), "Increase quantity")
    ),
  };
};

const drawRating = ({ account }: App, product: Product) => {
  const count = numberOf(product.review_count) ?? 0;
  const average = numberOf(product.average_rating);
  return account.flag("ai-agent-shopping-assistant-product-reviews-in-chat") &&
    count > 0 &&
    average !== undefined
    ? element(
        "p",
        { "aria-label": `Rated ${average} out of 5, ${count} reviews` },
        `★ ${average} (${count})`
      )
    : undefined;
};

interface Options {
  app: App;
  /** Send a question about the product. */
  onAsk: (text: string, metadata: Fields) => void;
  /** Ask for similar products. Undefined when the account does not offer that. */
  onSimilar?: (() => void) | undefined;
  currency: string | undefined;
  kind: string;
  parent: Element | null | undefined;
  product: Product;
  store: StoreData;
}

const questionsFlag =
  "linear.task_AIEXP-7932.conversation-starters-in-pdp-drawer";

/** Details of one product, over the conversation. */
export const openProductDrawer = (options: Options) => {
  const { app, currency, kind, onAsk, onSimilar, product, store } = options;
  const { account, chat, texts, track } = app;
  const title = textOf(product.title) ?? "Product";
  const sheet = openSheet({
    closeLabel: `Close ${title} product details`,
    label: `${title} product details`,
    parent: options.parent,
  });
  const products = [{ id: String(product.id) }];
  const report = (step: string, details: Fields = {}) =>
    track(`conversation-product-details-drawer-${step}`, {
      metadata: { products, ...details },
    });

  const ask = async (starter: Starter, page: string) => {
    report("suggested-product-question-clicked");
    sheet.close();
    onAsk(
      starter.text,
      await pickedMetadata(app, store, starter, "product-details-drawer", page)
    );
  };
  const loadQuestions = async (place: Element, page: string | undefined) => {
    if (!page || !account.flag(questionsFlag)) {
      return;
    }
    try {
      const starters = await loadStarters(app, page);
      place.replaceChildren(
        ...starters.map((starter) =>
          button(starter.text, "entry", () => {
            void ask(starter, page);
          })
        )
      );
    } catch {
      // The details work without suggested questions.
    }
  };

  const show = (details: Fields) => {
    const status = element("span", {
      "aria-live": "polite",
      class: "visually-hidden",
    });
    const price = element("div");
    const counter = createCounter();
    const items = galleryOf(details);
    const gallery = createGallery({ app, items }, report);
    const add = element(
      "button",
      { class: "primary", type: "button" },
      texts.app("addToCartButtonLabel")
    );
    const picker = createPicker({
      app,
      currency,
      details,
      first: numberOf(product.variant_id),
    });
    let isAdding = false;
    const redraw = () => {
      price.replaceChildren(picker.price());
      add.disabled = isAdding || !picker.canAdd;
      const place = pictureIndex(items, picker.variant);
      if (place !== -1) {
        gallery.show(place);
      }
    };
    const put = async () => {
      isAdding = true;
      redraw();
      track(`${kind}-product-details-drawer-cart-add-to-cart-clicked`, {
        metadata: { products },
      });
      const error = await addToCart(app, store, {
        plan: picker.plan,
        product,
        quantity: counter.count,
        variant: picker.variant,
      });
      isAdding = false;
      redraw();
      if (error) {
        app.notify(error, errorTime);
        return;
      }
      status.textContent = `${title} added to the cart`;
      chat.messages.element.parentElement?.after(status);
      setTimeout(() => status.remove(), statusTime);
      sheet.close();
    };
    add.addEventListener("click", () => {
      void put();
    });
    picker.node.addEventListener("change", redraw);
    redraw();
    const page = textOf(details.url) ?? textOf(product.url);
    const heading = textOf(details.title) ?? title;
    const questions = element("div", { class: "row" });
    void loadQuestions(questions, page);
    const similar =
      onSimilar &&
      button(
        texts.app("moreLikeThis"),
        "secondary",
        () => {
          onSimilar();
          sheet.close();
        },
        `More products like ${title}`
      );
    if (similar) {
      similar.disabled = app.assistant.isWaiting;
    }
    sheet.body.replaceChildren(
      gallery.node,
      ...(similar ? [similar] : []),
      element(
        "h2",
        {},
        page ? element("a", { href: page, target: "_blank" }, heading) : heading
      ),
      price,
      ...[
        drawRating(app, product),
        picker.node,
        drawDescription(app, details),
      ].filter((part) => part !== undefined),
      questions,
      element("div", { class: "row" }, counter.node, add)
    );
  };
  const load = async () => {
    sheet.body.replaceChildren(
      element("p", { "aria-busy": "true", role: "status" }, "…")
    );
    const details = await store.product(textOf(product.url) ?? "", product.id);
    if (!sheet.isOpen) {
      return;
    }
    if (details && fieldsOf(details).id !== undefined) {
      show(details);
      return;
    }
    sheet.body.replaceChildren(
      element("p", { role: "alert" }, "Unable to load product details."),
      button(texts.app("reloadPage"), "secondary", () => {
        store.forgetProduct(textOf(product.url) ?? "");
        void load();
      })
    );
  };
  void load();
  return sheet;
};
