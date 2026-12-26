import { memberOf } from "@ownside/core/forms";

import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";

const longestText = 128;
const isHalf = (code: number) => code >= 0xd8_00 && code <= 0xdf_ff;
/** Drop half of a character that a cut left at the end. */
const wholeCharacters = (text: string) => {
  const last = text.at(-1)?.codePointAt(0) ?? 0;
  const pair = text.slice(-2).codePointAt(0) ?? 0;
  return isHalf(last) && pair <= 0xff_ff ? text.slice(0, -1) : text;
};
/** Whether people can type in an element or around it. */
const isEditable = (node: Node | null): boolean =>
  node instanceof HTMLElement
    ? memberOf(node, "isContentEditable")
    : Boolean(node?.parentElement && isEditable(node.parentElement));
interface ReadOptions {
  limit?: number | undefined;
  /** Leave out nodes, with everything in them. */
  skips?: ((node: Node) => boolean) | undefined;
}
/** The text of a node without what people typed into text areas. */
export const readText = (
  node: Node,
  { limit = longestText, skips }: ReadOptions = {}
): string => {
  if (skips?.(node)) {
    return "";
  }
  if (
    memberOf(node, "nodeType") === Node.TEXT_NODE ||
    memberOf(node, "nodeType") === Node.CDATA_SECTION_NODE
  ) {
    return node.nodeValue ?? "";
  }
  if (
    !(node instanceof Element) ||
    memberOf(node, "localName") === "textarea"
  ) {
    return "";
  }
  let text = "";
  for (const child of memberOf(node, "childNodes")) {
    const added = readText(child, { limit: limit - text.length, skips });
    if (text.length + added.length >= limit) {
      return text + wholeCharacters(added.slice(0, limit - text.length));
    }
    text += added;
  }
  return text;
};

/** Decide which text of the page may be sent. */
export const createTextRules = (config: Config, consent: ConsentTiers) => {
  const allowed = () => config.list("allowedText").map(String);
  const allowsAll = () =>
    !config.flag("excludeAllText") && consent.textMode() === "all";
  return {
    allowsAll,
    capture(node: Node) {
      const names = allowed();
      const text = readText(node, { skips: isEditable });
      const trimmed = text.trim();
      const permitted =
        consent.textMode() !== "none" &&
        (allowsAll() || names.includes(trimmed) || names.includes(text));
      if (!permitted) {
        return;
      }
      return names.length > 0 ? trimmed : text;
    },
  };
};
export type TextRules = ReturnType<typeof createTextRules>;
