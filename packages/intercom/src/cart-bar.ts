import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { blocksHtml } from "./blocks.js";
import { idOf, partsOf, rowsOf } from "./data.js";
import { followLink, sentLink } from "./links.js";
import { textBlocks } from "./parts.js";
import { kindOf, plainReply } from "./reports.js";
import type { Services } from "./services.js";
import { reportSource } from "./sources.js";
import { button } from "./ui.js";

const place = ["messenger", "in_conversation"] as const;

/** Whether the service marked a link in the content as a way to pay. */
const isCheckout = (part: Fields, href: string) => {
  const page = new DOMParser().parseFromString(
    rowsOf(part.blocks)
      .map((block) => textOf(block.text) ?? "")
      .join(""),
    "text/html"
  );
  return [...page.querySelectorAll("a[data-checkout-url]")].some(
    (link) => link.getAttribute("href") === href
  );
};

/** What the visitor's cart holds, above the composer, and links in messages. */
export const createCartBar = (
  {
    labels,
    metrics,
    navigate,
    openLink,
    run,
  }: Pick<Services, "labels" | "metrics" | "navigate" | "openLink" | "run">,
  conversation: () => Fields
) => {
  const node = element("div", { class: "cart", hidden: true });
  return {
    draw() {
      const cart = fieldsOf(
        partsOf(conversation()).findLast((part) => part.cart_content)
          ?.cart_content
      );
      const url = textOf(cart.checkout_url);
      node.hidden = !rowsOf(cart.lines).length;
      node.replaceChildren(
        element(
          "span",
          {},
          labels.cart(numberOf(cart.total_quantity) ?? 0, textOf(cart.subtotal))
        ),
        ...(url
          ? [
              button(
                labels.checkout,
                () => {
                  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
                  metrics.add(["clicked", "link", ...place], {
                    conversation_id: conversation().id,
                    url,
                    is_checkout_link: true,
                  });
                  openLink(url);
                },
                "primary"
              ),
            ]
          : [])
      );
    },
    element: node,
    /** Follow and report a click on a link inside a message. */
    follow(target: Element, event: Event) {
      const href = target.closest("a")?.getAttribute("href");
      const id = target.closest<HTMLElement>(".message")?.dataset.id;
      const part = partsOf(conversation()).find((item) => idOf(item.id) === id);
      if (!href || !part) {
        return;
      }
      const { id: conversationId } = conversation();
      const link = sentLink(blocksHtml(textBlocks(part)), href);
      const { address: url, open } = link
        ? followLink({ navigate, run }, link, event)
        : { address: href };
      reportSource(metrics, conversation(), part, href);
      const kind = kindOf(part);
      const isFirst = id?.startsWith("message-") ?? false;
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metrics.add(["clicked", "link", ...place], {
        conversation_id: conversationId,
        [isFirst ? "message_id" : "comment_id"]: part.id,
        url,
        partType: kind === plainReply ? undefined : kind,
        ...(isCheckout(part, href) && { is_checkout_link: true }),
      });
      if (open) {
        // What closing the messenger reports comes first.
        queueMicrotask(open);
      }
    },
  };
};
