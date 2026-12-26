import { memberOf, wordOf } from "./items.js";
import { isDraft, isSecret } from "./page-safety.js";
import { tidyText } from "./tracker-text.js";

const skipped = /^(?:#COMMENT|CANVAS|LINK|NOSCRIPT|SCRIPT|STYLE)$/iu;
/** List a node and its descendants, without scripts and styles. */
const readable = (root: Node) => {
  const nodes: Node[] = [];
  const stack = [root];
  let left = false;
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (skipped.test(node.nodeName) || isDraft(node)) {
      left = true;
    } else {
      nodes.push(node);
      stack.push(...[...node.childNodes].toReversed());
    }
  }
  return { left, nodes };
};

/** Name a link by its text, or by an attribute when it has no text. */
export const linkText = (link: Element) => {
  const visible = wordOf(memberOf(link, "innerText"));
  const text = tidyText(visible || link.textContent || "");
  const { left, nodes } = readable(link);
  if (text && !left) {
    return text;
  }
  const pieces = nodes.map(({ nodeValue }) => nodeValue ?? "").join("");
  const elements = nodes.filter((node) => node instanceof Element);
  const first = (name: string, tag?: string) =>
    elements
      .filter(({ nodeName }) => !tag || nodeName.toUpperCase() === tag)
      .filter((element) => name !== "value" || !isSecret(element))
      .map((element) => tidyText(element.getAttribute(name) ?? ""))
      .find(Boolean);
  return (
    tidyText(pieces) ||
    first("alt") ||
    first("title") ||
    first("value", "INPUT") ||
    first("src", "IMG") ||
    ""
  );
};
