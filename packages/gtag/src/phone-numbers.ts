import { later } from "@ownside/core/client";

const retries = 10;
const pause = 500;

/** Write a forwarding number in the style of the number that it replaces. */
export const formatNumber = (
  number: string,
  style: string,
  fallback: string
) => {
  const digits = style.replaceAll(/\D/gu, "").length;
  if (!/^\+1\d{10}$/u.test(number) || (digits !== 10 && digits !== 11)) {
    return fallback;
  }
  const replacement = [...number].slice(digits === 11 ? 1 : 2);
  return style.replaceAll(/\d/gu, () => replacement.shift() ?? "");
};

const callLink = (node: Node) => {
  const element = node instanceof Element ? node : node.parentElement;
  const link = element?.closest("a");
  return link?.href.startsWith("tel:") ? link : undefined;
};

const textNodes = () => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const { currentNode } = walker;
    if (
      currentNode instanceof Text &&
      currentNode.parentElement?.closest("script") === null
    ) {
      nodes.push(currentNode);
    }
  }
  return nodes;
};

export type CallStatus = "autoreplace fail" | "receiver not found" | "success";

/** Change phone numbers on the page, and remember the first link for later. */
export const phoneNumbers = (
  signal: AbortSignal,
  report: (status: CallStatus) => void
) => {
  let linked: string | undefined;
  const dial = (node: Node, number: string) => {
    const link = callLink(node);
    if (link) {
      linked ??= link.href.slice("tel:".length);
      link.href = `tel:${number}`;
    }
  };
  const replaceText = (shown: string, text: string, number: string) => {
    const pattern = new RegExp(
      String.raw`\(?${[...shown.replaceAll(/\D/gu, "")].join("[^0-9]{0,3}")}`,
      "gu"
    );
    let found = false;
    for (const node of textNodes()) {
      const changed = node.data.replaceAll(pattern, () => text);
      if (changed !== node.data) {
        node.data = changed;
        dial(node, number);
        found = true;
      }
    }
    return found;
  };
  return {
    /** The number behind the first changed link. Undefined before any change. */
    get linked() {
      return linked;
    },
    /** Find a number in the text of the page, which may still be loading. */
    replace(shown: string, text: string, number: string) {
      if (!/\d/u.test(shown)) {
        report("autoreplace fail");
        return;
      }
      let left = retries;
      const attempt = () => {
        if (replaceText(shown, text, number)) {
          report("success");
          if (document.readyState === "loading") {
            window.addEventListener(
              "load",
              () => replaceText(shown, text, number),
              { once: true, signal }
            );
          }
        } else if (left > 0) {
          left -= 1;
          later(signal, pause, attempt);
        } else {
          report("autoreplace fail");
        }
      };
      attempt();
    },
    /** Fill the elements with this ID or class. */
    show(name: string, text: string, number: string) {
      const elements = new Set(
        document.querySelectorAll(`.${CSS.escape(name)}`)
      );
      const named = document.querySelector(`#${CSS.escape(name)}`);
      if (named) {
        elements.add(named);
      }
      for (const element of elements) {
        element.textContent = text;
        dial(element, number);
      }
      report(elements.size > 0 ? "success" : "receiver not found");
    },
  };
};
