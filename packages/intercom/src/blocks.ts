import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { sanitizeHtml } from "@ownside/widget/rich-text";

const escapes = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
]);
export const escapeHtml = (text: string) =>
  text.replaceAll(/[&<>"]/gu, (mark) => escapes.get(mark) ?? mark);

const link = (url: string, label: string) =>
  `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`;
const list = (tag: string, items: Value) =>
  `<${tag}>${listOf(items)
    .map((item) => {
      const text = isText(item) ? item : (textOf(fieldsOf(item).text) ?? "");
      return `<li>${text}</li>`;
    })
    .join("")}</${tag}>`;
const table = (rows: Value) =>
  `<table><tbody>${listOf(rows)
    .map(
      (row) =>
        `<tr>${listOf(fieldsOf(row).cells)
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          .map((cell) => `<td>${blocksHtml(fieldsOf(cell).content)}</td>`)
          .join("")}</tr>`
    )
    .join("")}</tbody></table>`;

const paragraph = ({ text }: Fields) => (text ? `<p>${textOf(text)}</p>` : "");
const addressOf = ({ linkUrl, url }: Fields) =>
  textOf(url) ?? textOf(linkUrl) ?? "";
const picture = (block: Fields) => {
  const text = textOf(block.attribution) ?? textOf(block.altText) ?? "";
  const image = `<img src="${escapeHtml(addressOf(block))}" alt="${escapeHtml(text)}">`;
  const target = textOf(block.linkUrl);
  return target ? `<a href="${escapeHtml(target)}">${image}</a>` : image;
};
const linked = (block: Fields) => {
  const url = addressOf(block);
  const text = textOf(block.text) || textOf(block.title) || textOf(block.name);
  return url ? link(url, text || url) : (text ?? "");
};
const files = ({ attachments }: Fields) =>
  listOf(attachments)
    .map((item) => {
      const { name, url } = fieldsOf(item);
      return link(textOf(url) ?? "", textOf(name) ?? "");
    })
    .join("");
const smallHeading = ({ text }: Fields) => `<h4>${textOf(text) ?? ""}</h4>`;
const ordered = ({ items }: Fields) => list("ol", items);
const unordered = ({ items }: Fields) => list("ul", items);
/** Interactive blocks have a control of their own. */
const nothing = () => "";

const renderers = new Map<string, (block: Fields) => string>([
  ["attachmentList", files],
  ["button", linked],
  [
    "callout",
    ({ content, text }) =>
      // oxlint-disable-next-line no-use-before-define -- Blocks can hold blocks.
      `<blockquote>${blocksHtml(content) || (textOf(text) ?? "")}</blockquote>`,
  ],
  [
    "code",
    ({ text }) => `<pre><code>${escapeHtml(textOf(text) ?? "")}</code></pre>`,
  ],
  ["conversationRating", nothing],
  ["heading", ({ text }) => `<h3>${textOf(text) ?? ""}</h3>`],
  ["horizontalRule", () => "<hr>"],
  ["image", picture],
  ["link", linked],
  ["messengerCard", nothing],
  ["orderedList", ordered],
  ["orderedNestedList", ordered],
  ["paragraph", ({ text }) => `<p>${textOf(text) ?? ""}</p>`],
  ["subheading", smallHeading],
  ["subheading3", smallHeading],
  ["subheading4", smallHeading],
  ["table", ({ rows }) => table(rows)],
  ["unorderedList", unordered],
  ["unorderedNestedList", unordered],
  ["video", linked],
  ["videoFile", linked],
]);
const blockHtml = (block: Fields) =>
  (renderers.get(textOf(block.type) ?? "") ?? paragraph)(block);

/** Turn content blocks into markup. The caller must sanitize the result. */
export const blocksHtml = (blocks: Value): string =>
  listOf(blocks)
    .map((block) => blockHtml(fieldsOf(block)))
    .join("");

/** Draw content blocks. Only passive markup from an allowlist survives. */
export const renderBlocks = (blocks: Value) =>
  sanitizeHtml(blocksHtml(blocks), true);

/** Plain text of content blocks, for previews and labels. */
export const blocksText = (blocks: Value) =>
  (renderBlocks(blocks).textContent ?? "").trim();
