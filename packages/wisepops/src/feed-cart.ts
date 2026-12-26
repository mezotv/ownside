import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isNumber, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Network } from "./network.js";
import { hostOf } from "./site.js";

type Publish = (event: Value, data: Fields) => Promise<void> | undefined;
// Shopify themes declare both in a classic script, not always on the window.
declare const PUB_SUB_EVENTS: { cartUpdate?: string } | undefined;
declare const publish: Publish | undefined;

const bubble = "cart-icon-bubble";
const prefix = "shopify-section-";
const mostSections = 5;
const timeout = 5000;
const counters = "cart-count, [data-cart-count], .cart-count";
const root = () => hostOf(window).Shopify?.routes?.root ?? "";

const rank = (name: string) => {
  if (/drawer/iu.test(name)) {
    return 0;
  }
  return /notification/iu.test(name) ? 1 : 2;
};
/** The parts of the page that show the cart. Shopify can render them again. */
const cartSections = () => {
  const names = [...document.querySelectorAll(`[id^="${prefix}"]`)]
    .map(({ id }) => id.slice(prefix.length))
    .filter((name) => /cart/iu.test(name) && name !== bubble);
  return [
    bubble,
    ...[...new Set(names)].toSorted((left, right) => rank(left) - rank(right)),
  ].slice(0, mostSections);
};
const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");
const showSections = (sections: Fields) => {
  for (const [name, value] of Object.entries(sections)) {
    const html = textOf(value);
    if (!html) {
      continue;
    }
    const id = CSS.escape(prefix + name);
    const target =
      name === bubble
        ? (document.querySelector(`#${bubble}`) ??
          document.querySelector(`.${bubble}`))
        : /cart/iu.test(name) && document.querySelector(`#${id}`);
    if (target) {
      const { body } = parse(html);
      const part = name === bubble ? null : body.querySelector(`#${id}`);
      target.replaceChildren(...(part ?? body).childNodes);
    }
  }
};
/** Tell the theme and its apps that the cart changed. */
const announce = async (cartData: Fields, productVariantId: number) => {
  document.documentElement.dispatchEvent(
    new CustomEvent("cart:refresh", { bubbles: true })
  );
  document.dispatchEvent(new CustomEvent("cart:build"));
  try {
    const event = PUB_SUB_EVENTS?.cartUpdate;
    if (event && isCallable(publish)) {
      await publish(event, {
        cartData,
        productVariantId,
        source: "wisepops-feed",
      });
    }
  } catch {
    // Most themes do not have these names, and a subscriber can fail.
  }
};
const refreshCounters = async (network: Network) => {
  try {
    const response = await network.fetch(`${root()}cart.js`, {
      signal: AbortSignal.timeout(timeout),
    });
    const count = parseFields(await response.text())?.item_count;
    if (!isNumber(count)) {
      return;
    }
    for (const node of document.querySelectorAll(counters)) {
      if (!node.children.length && /^\s*\d+\s*$/u.test(node.textContent)) {
        node.textContent = String(count);
        if (count > 0) {
          node.removeAttribute("hidden");
        }
      }
    }
  } catch {
    // The theme shows the new count after the next page view.
  }
};

/**
 * Put one item into the cart of the shop. Returns a message when the shop
 * refuses, and calls `onAnswer` as soon as the shop has answered.
 */
export const addToCart = async (
  network: Network,
  variantId: number,
  onAnswer: () => void
) => {
  try {
    const response = await network.fetch(`${root()}cart/add.js`, {
      body: JSON.stringify({
        items: [{ id: variantId, quantity: 1 }],
        sections: cartSections().join(","),
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const answer = parseFields(await response.text());
    if (!answer) {
      return "Invalid answer";
    }
    onAnswer();
    if (answer.description) {
      return textOf(answer.description) ?? "Unknown error";
    }
    showSections(fieldsOf(answer.sections));
    announce(answer, variantId);
    refreshCounters(network);
  } catch (error) {
    return error instanceof Error ? error.message : "Unknown error";
  }
};
