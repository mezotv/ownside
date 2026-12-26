import { part } from "./guide-dom.js";
import type { Child } from "./guide-dom.js";
import { card } from "./guide-styles.js";

const marked = /\[(?<label>[^\]]*)\]\((?<target>[^)]+)\)/gu;
const bare = /https?:\/\/\S+/gu;

const isWebAddress = (address: string) =>
  URL.canParse(address) &&
  ["http:", "https:"].includes(new URL(address).protocol);
const link = (href: string, label: string) =>
  part(
    "a",
    {
      attributes: { href, rel: "noopener noreferrer", target: "_blank" },
      style: card.link,
    },
    label
  );

/** Find plain addresses. Punctuation at their end belongs to the sentence. */
const linkAddresses = (text: string) => {
  const parts: Child[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(bare)) {
    const address = found.replace(/[!,.:;?]+$/u, "");
    const isLink = isWebAddress(address);
    parts.push(
      text.slice(from, index) || undefined,
      isLink ? link(address, address) : found
    );
    from = index + (isLink ? address : found).length;
  }
  parts.push(text.slice(from) || undefined);
  return parts;
};
/** Turn `[label](address)` and plain web addresses into links. */
export const linkText = (text: string) => {
  const parts: Child[] = [];
  let from = 0;
  for (const { 0: found, groups, index } of text.matchAll(marked)) {
    const target = groups?.target?.trim() ?? "";
    parts.push(
      ...linkAddresses(text.slice(from, index)),
      isWebAddress(target) ? link(target, groups?.label ?? "") : found
    );
    from = index + found.length;
  }
  parts.push(...linkAddresses(text.slice(from)));
  return parts.filter((entry) => entry !== undefined);
};
