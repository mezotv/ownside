import { safeLink } from "./urls.js";

export type Token =
  | { type: "text" | "strong" | "emphasis" | "code"; text: string }
  | { type: "link"; text: string; href: string }
  | { type: "break" };

const plain =
  /(?<url>https?:\/\/[^\s<>"]+)|(?<email>(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(?<newline>\r?\n)/giu;
const markdown =
  /\[(?<label>[^[\]\n]+)\]\((?<target>(?:(?!\]\()[^)\s]){1,4096})\)|\*\*(?<strong>[^*\n]+)\*\*|(?<![\w*])[*_](?<emphasis>[^*_\n]+)[*_](?![\w*])|`(?<code>[^`\n]+)`/gu;
const trailing = new Set(".,;:!?)]}'\"");
/** Sentence punctuation after an address is not part of the address. */
const addressOf = (url: string) => {
  let end = url.length;
  while (trailing.has(url.charAt(end - 1))) {
    end -= 1;
  }
  return url.slice(0, end);
};

const link = (text: string, target: string): Token => {
  const href = safeLink(target);
  return href ? { href, text, type: "link" } : { text, type: "text" };
};

/** Split text into links, line breaks and plain runs. */
export const tokenizeText = (value: string) => {
  const tokens: Token[] = [];
  let offset = 0;
  const pushText = (text: string) => {
    if (text) {
      tokens.push({ text, type: "text" });
    }
  };
  for (const match of value.matchAll(plain)) {
    pushText(value.slice(offset, match.index));
    offset = match.index + match[0].length;
    const { email, newline, url } = match.groups ?? {};
    if (newline) {
      tokens.push({ type: "break" });
    } else if (url) {
      const address = addressOf(url);
      tokens.push(link(address, address));
      pushText(url.slice(address.length));
    } else if (email) {
      tokens.push(link(email, `mailto:${email}`));
    }
  }
  pushText(value.slice(offset));
  return tokens;
};

/** Read the small inline Markdown subset that chat services send. */
export const tokenizeMarkdown = (value: string) => {
  const tokens: Token[] = [];
  let offset = 0;
  for (const match of value.matchAll(markdown)) {
    tokens.push(...tokenizeText(value.slice(offset, match.index)));
    offset = match.index + match[0].length;
    const { code, emphasis, label, strong, target } = match.groups ?? {};
    if (label && target) {
      tokens.push(link(label, target));
    } else if (strong) {
      tokens.push({ text: strong, type: "strong" });
    } else if (emphasis) {
      tokens.push({ text: emphasis, type: "emphasis" });
    } else if (code) {
      tokens.push({ text: code, type: "code" });
    }
  }
  tokens.push(...tokenizeText(value.slice(offset)));
  return tokens;
};
