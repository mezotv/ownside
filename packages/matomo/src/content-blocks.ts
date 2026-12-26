import type { Scalar } from "./types.js";
import { absoluteUrl, encode } from "./url.js";

const contentNodes = [
  ".matomoTrackContent",
  ".piwikTrackContent",
  "[data-track-content]",
];
const contentNode = contentNodes.join(",");
const ignored =
  "[data-content-ignoreinteraction],.matomoContentIgnoreInteraction,.piwikContentIgnoreInteraction";
const pieces = [
  "[data-content-piece]",
  ".matomoContentPiece",
  ".piwikContentPiece",
];
const targets = [
  '[data-content-target]:not([data-content-target=""])',
  "[data-content-target]",
  ".matomoContentTarget",
  ".piwikContentTarget",
];

export interface ContentBlock {
  name: string;
  piece: string;
  target: string;
}

const first = (node: Element, selector: string) =>
  node.matches(selector) ? node : node.querySelector(selector);
const firstOf = (node: Element, selectors: readonly string[]) => {
  for (const selector of selectors) {
    const found = first(node, selector);
    if (found) {
      return found;
    }
  }
};
/** Read an attribute from the first element that has a value for it. */
const firstValue = (node: Element, name: string) =>
  first(node, `[${name}]:not([${name}=""])`)?.getAttribute(name);

// Matomo reports the last content block on the page first.
const ordered = (nodes: Element[]) => [...new Set(nodes)].toReversed();

export const findContent = () =>
  ordered(
    contentNodes.flatMap((selector) => [...document.querySelectorAll(selector)])
  );

/** Content blocks in a part of the page. Matomo skips the newer class here. */
export const findContentWithin = (scope: Document | Element) => {
  const [, legacy = "", attribute = ""] = contentNodes;
  const nodes = [legacy, attribute].flatMap((selector) => [
    ...scope.querySelectorAll(selector),
  ]);
  if ("matches" in scope && scope.matches(contentNode)) {
    nodes.push(scope);
  }
  return ordered(nodes);
};

export const parentContent = (node: Element) => node.closest(contentNode);
const pieceOf = (node: Element) => firstOf(node, pieces) ?? node;
/** The element that the page marked as the one to click. */
export const markedTarget = (node: Element) => firstOf(node, targets);
export const targetOf = (node: Element) => markedTarget(node) ?? node;
export const ignoresInteraction = (node: Element) => node.matches(ignored);

/** Tell if a click on an element counts for a content block. */
export const acceptsInteraction = (block: Element, clicked: Node) =>
  !ignoresInteraction(targetOf(block)) &&
  (markedTarget(block)?.contains(clicked) ?? true);

const mediaUrl = (node: Element): string | null | undefined => {
  const name = node.localName;
  if (["img", "embed", "video", "audio"].includes(name)) {
    return firstValue(node, "src");
  }
  if (name !== "object") {
    return;
  }
  const data = node.getAttribute("data");
  if (data) {
    return data;
  }
  const movie = node
    .querySelector('param[name="movie"]')
    ?.getAttribute("value");
  const embed = node.querySelector("embed");
  return movie || (embed && mediaUrl(embed));
};

const isOwnDomain = (url: string) => {
  const { host, origin } = window.location;
  const index = url.indexOf(host);
  return url.startsWith(origin) || (index !== -1 && index <= 8);
};
const withoutOwnDomain = (url: string) =>
  /^https?:\/\/[^/]+/u.test(url) && isOwnDomain(url)
    ? url.replace(/^.*\/\/[^/]+/u, "") || "/"
    : url;

const readPiece = (node: Element) => {
  const named = firstValue(node, "data-content-piece");
  if (named) {
    return named;
  }
  const media = mediaUrl(pieceOf(node));
  return media ? absoluteUrl(media) : "";
};

const readName = (node: Element) => {
  const named = firstValue(node, "data-content-name");
  if (named) {
    return named;
  }
  const piece = readPiece(node);
  return piece
    ? withoutOwnDomain(piece)
    : [node, pieceOf(node), targetOf(node)]
        .map((entry) => entry.getAttribute("title"))
        .find(Boolean);
};

const readTarget = (node: Element) => {
  const target = targetOf(node);
  const named = firstValue(target, "data-content-target");
  if (named) {
    return named;
  }
  const href =
    target.getAttribute("href") || pieceOf(node).getAttribute("href");
  return href ? absoluteUrl(href) : "";
};

export const readBlock = (node: Element): ContentBlock => ({
  name: readName(node)?.trim() || "Unknown",
  piece: readPiece(node).trim() || "Unknown",
  target: readTarget(node).trim(),
});

export const impressionParameters = ({ name, piece, target }: ContentBlock) =>
  `c_n=${encode(name)}&c_p=${encode(piece)}${target ? `&c_t=${encode(target)}` : ""}&ca=1`;

export const interactionParameters = (
  interaction: Scalar,
  { name, piece, target }: ContentBlock
) => {
  const parts = [
    ["c_i", interaction],
    ["c_n", name],
    ["c_p", piece],
    ["c_t", target],
  ] as const;
  return [
    ...parts
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${encode(value)}`),
    "ca=1",
  ].join("&");
};
