import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Services } from "./services.js";

const longest = 5000;
const drafts = '[contenteditable]:not([contenteditable="false" i])';

const shorten = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  return bytes.length > longest
    ? `${new TextDecoder().decode(bytes.slice(0, longest)).slice(0, -1)}...[truncated]`
    : text;
};

/** Text that the visitor can see, without what the visitor writes on the page. */
const visibleText = (root: HTMLElement): string => {
  if (!root.querySelector(drafts)) {
    // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- Only the text that the visitor can see is sent.
    return root.innerText.trim();
  }
  const pieces = [...root.childNodes].map((node) => {
    if (node instanceof HTMLElement) {
      return node.matches(drafts) || !node.checkVisibility()
        ? ""
        : visibleText(node);
    }
    return node instanceof Text ? node.data.trim() : "";
  });
  return pieces.filter(Boolean).join("\n");
};

/** Text of the page for the bot, when both the site and the workspace want it. */
export const pageData = ({
  data,
  metrics,
  options,
  session,
}: Pick<Services, "data" | "metrics" | "options" | "session">): Fields => {
  const { root } = options.pageData ?? {};
  if (!root || data.features.fin_send_current_page_data !== true) {
    return {};
  }
  const url = metrics.pageUrl();
  const page = document.querySelector<HTMLElement>(root);
  const text = page && !page.matches(drafts) ? visibleText(page) : "";
  if (!url || !text) {
    return {};
  }
  return {
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    current_page_data: JSON.stringify({
      title: textOf(session.state.settings.page_title) ?? document.title,
      url,
      content_text: shorten(text),
    }),
  };
};
