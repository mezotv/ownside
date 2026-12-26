import { findEmoji } from "./emoji.js";
import type { Content, Kit } from "./kit.js";

const tokens =
  /(?<mail>[\w.-]+@[\w-]+(?:\.[\w-]+)+)|(?<url>(?:https?:\/\/|www\.)[^\s<]*[^\s<!"'),.:;?\]*_~])|(?:\*\*(?<strong>[^*]+)\*\*)|(?:__(?<bold>[^_]+)__)|(?:(?<![\w*])\*(?<em>[^\s*][^*]*)\*)|(?:(?<!\w)_(?<slanted>[^\s_][^_]*)_(?!\w))|(?:`(?<code>[^`]+)`)|(?::(?<emoji>[\w+-]+):)|(?<mention>(?<!\w)@[\w-]+)/gu;

export interface RichTextOptions {
  /** Without formatting only emoji names are replaced. */
  isPlain?: boolean;
}

/** Turn a small part of Markdown, addresses and emoji names into elements. */
export const richText = (
  { link, make }: Kit,
  text: string,
  { isPlain = false }: RichTextOptions = {}
) => {
  const content: Content[] = [];
  let end = 0;
  const format = (groups: Record<string, string | undefined>) => {
    const { code, emoji, mail, mention, url } = groups;
    if (emoji) {
      return findEmoji(emoji);
    }
    if (isPlain) {
      return;
    }
    if (mail) {
      return link(`mailto:${mail}`, mail);
    }
    if (url) {
      return link(url.startsWith("www.") ? `https://${url}` : url, url);
    }
    if (code) {
      return make("code", {}, code.trim());
    }
    const strong = groups.strong ?? groups.bold ?? mention;
    const slanted = groups.em ?? groups.slanted;
    return strong ? make("strong", {}, strong) : make("em", {}, slanted);
  };
  for (const match of text.matchAll(tokens)) {
    const part = format(match.groups ?? {});
    if (part !== undefined) {
      content.push(text.slice(end, match.index), part);
      end = match.index + match[0].length;
    }
  }
  content.push(text.slice(end));
  return make("p", { class: "text" }, ...content);
};
