import { closingAt } from "@ownside/replay/declarations";
import { frameAddress } from "@ownside/replay/frame-address";

import { blockTypes, defaultOrganization } from "./settings.js";
import type { AttributeRule, Settings, UrlRule } from "./settings.js";
import { urlScrubber } from "./urls.js";
import type { View } from "./view.js";

const excludedAddress = "https://fs-excluded.invalid";
const currentAddress = "https://fs-currenturl.invalid";
const email = /[\w.+-]+@[a-z\d-]+\.[a-z\d.-]+/giu;
const address =
  /(?:(?:https?|ftps?|wss?|blobs?|files?):|(?<![\w./:%-])(?=\/\/[^\s/?#]*[.:@]))\/\/(?:[\w$\-.@&+#/;:=?~'!*(),]|%[\da-f]{2})+/giu;
const cssAddress = /(?:url\(\s*(?<quote>["']?)|@import\s+(?<mark>["']))/giu;
const hint = /^\s*(?:(?:prefetch|preload|prerender)\s*)+$/iu;
const neededHint = /(?:worklet|script|worker|font|fetch)\s*$/iu;

/** Keep the shape of a text: the length of its lines and the space around it. */
export const maskText = (text: string) => {
  const trimmed = text.trim();
  if (!trimmed) {
    return text;
  }
  const lead = text.length - text.trimStart().length;
  const trail = text.length - text.trimEnd().length;
  const lines = trimmed.split("\n").map((line) => line.length);
  const space = lead || trail ? ` ${lead} ${trail}` : "";
  return `\u{FFFF}${lines.join(":")}${space}`;
};

/** SVG attributes keep their capital letters. */
const camelCase = new Map(
  `allowReorder attributeName attributeType autoReverse baseFrequency baseProfile calcMode
  clipPathUnits contentScriptType contentStyleType diffuseConstant edgeMode
  externalResourcesRequired filterRes filterUnits glyphRef gradientTransform gradientUnits
  kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle
  markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength
  patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha
  preserveAspectRatio primitiveUnits refX refY referrerPolicy repeatCount repeatDur
  requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset
  stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength
  viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan`
    .split(/\s+/u)
    .map((name) => [name.toLowerCase(), name])
);
const attributeName = (name: string) =>
  camelCase.get(name.toLowerCase()) ?? name.toLowerCase();

const matcher = ({ name, prefix }: AttributeRule) => {
  if (!prefix) {
    return (attribute: string) => attribute === name;
  }
  try {
    // Accounts write these expressions for browsers without Unicode mode.
    // oxlint-disable-next-line require-unicode-regexp -- Unicode mode rejects some of them.
    const pattern = new RegExp(`^(?:${name})`, "i");
    return (attribute: string) => pattern.test(attribute);
  } catch {
    // A rule that cannot be read must not reveal anything.
    return () => true;
  }
};

/** Name an element like the recording does. */
export const tagOf = (element: Element) => {
  const isSvg = element.namespaceURI === "http://www.w3.org/2000/svg";
  return `${isSvg ? "svg:" : ""}${element.localName.toLowerCase()}`;
};

/** Replace every address in a style, up to the quote or bracket that ends it. */
const excludeAddresses = (style: string) => {
  let cleaned = "";
  let at = 0;
  cssAddress.lastIndex = 0;
  for (
    let found = cssAddress.exec(style);
    found;
    found = cssAddress.exec(style)
  ) {
    const { mark, quote } = found.groups ?? {};
    const from = cssAddress.lastIndex;
    cleaned += style.slice(at, from) + excludedAddress;
    at = closingAt(style, from, mark || quote || ")");
    cssAddress.lastIndex = at + 1;
  }
  return cleaned + style.slice(at);
};

export interface Scrubber {
  attribute: (
    element: Element,
    name: string,
    value: string,
    privacy: number
  ) => string | null;
  attributes: (element: Element, privacy: number) => [string, string][];
  css: (text: string) => string;
  /** Text that a page writes for itself, such as a console message. */
  log: (text: string) => string;
  /** The address without its query and fragment, and without what the account removes. */
  strictUrl: (url: string) => string;
  url: (url: string) => string;
}

/** A frame without an address of its own resolves addresses like the page around it. */
export const baseAddress = (view: View): string => {
  const base = view.document.baseURI;
  if (base !== "about:blank" || view.parent === view) {
    return base;
  }
  // SAFETY: Only frames of the same origin are recorded, so the parent is accessible.
  return baseAddress(view.parent as View);
};

const withoutFragment = (url: string) => url.split("#", 1)[0] ?? url;

/** Hints about later pages have no effect on this one, but can name private addresses. */
const isHint = (element: Element) =>
  element.localName === "link" &&
  hint.test(element.getAttribute("rel") ?? "") &&
  !neededHint.test(element.getAttribute("as") ?? "");

/** This attribute holds a whole document, which is recorded and masked as a frame. */
const isFrameSource = (element: Element, name: string) =>
  name === "srcdoc" && element.localName === "iframe";

const fieldNames = new Set(["input", "option", "select", "textarea"]);

/** The code of the page does not run in the replay, but can name the visitor. */
const isHandler = (name: string) => /^on[a-z]/u.test(name);

/** Frameworks copy what visitors enter into this attribute. `hidden` selects private fields. */
const hidesValue = (
  element: Element,
  name: string,
  privacy: number,
  hidden: string | undefined
) =>
  name === "value" &&
  fieldNames.has(element.localName) &&
  (privacy === blockTypes.exclude ||
    privacy === blockTypes.mask ||
    (hidden !== undefined && element.matches(hidden)));

export const createScrubber = (
  { organization }: Pick<Settings, "organization">,
  view: View,
  hidden?: string
): Scrubber => {
  const base = () => baseAddress(view);
  const scrubberFor = (rules: UrlRule[]) =>
    urlScrubber(rules, organization.maximumUrl, base);
  const url = scrubberFor(organization.urlRules);
  const strictUrl = scrubberFor([
    ...defaultOrganization.urlRules,
    ...organization.urlRules,
  ]);
  const rules = organization.attributeRules.map((rule) => ({
    ...rule,
    matches: matcher(rule),
  }));

  const css = (text: string) => {
    let cleaned = text;
    for (const current of new Set([view.location.href, base()])) {
      const known = withoutFragment(current);
      cleaned = cleaned
        .replaceAll(`${known}/#`, `${currentAddress}#`)
        .replaceAll(`${known}#`, `${currentAddress}#`);
    }
    return cleaned;
  };
  const scrubAddress = (tag: string, name: string, value: string) => {
    const isEmptyImage =
      !value &&
      (tag === "img" || tag === "source") &&
      (name === "src" || name === "srcset");
    if (isEmptyImage) {
      return "";
    }
    const cleaned =
      tag === "frame" || tag === "iframe" ? strictUrl(value) : url(value);
    const fragment = cleaned.indexOf("#");
    return value.startsWith("#") && fragment !== -1
      ? cleaned.slice(fragment)
      : cleaned;
  };
  const attribute: Scrubber["attribute"] = (
    element,
    name,
    written,
    privacy
  ) => {
    const value = frameAddress(element, name, written);
    const tag = tagOf(element);
    const actions = rules
      .filter(
        (rule) =>
          (rule.target === 0 || rule.target === privacy) &&
          (rule.tag === "*" || rule.tag === tag) &&
          rule.matches(name)
      )
      .map(({ action }) => action);
    const cleaned = name === "style" ? css(value) : value;
    switch (actions.length > 0 ? Math.min(...actions) : undefined) {
      case undefined: {
        return cleaned;
      }
      case 1: {
        return maskText(cleaned);
      }
      case 2: {
        return scrubAddress(tag, name, cleaned);
      }
      case 3: {
        return excludeAddresses(cleaned);
      }
      default: {
        return null;
      }
    }
  };
  return {
    attribute,
    attributes(element, privacy) {
      if (isHint(element)) {
        return [];
      }
      const described: [string, string][] = [];
      for (const { name: original, value } of element.attributes) {
        const name = attributeName(original);
        if (isFrameSource(element, name) || isHandler(name)) {
          continue;
        }
        const cleaned = attribute(element, name, value, privacy);
        if (cleaned !== null) {
          const isPrivate = hidesValue(element, name, privacy, hidden);
          described.push([name, isPrivate ? maskText(value) : cleaned]);
        }
      }
      return described;
    },
    css,
    log: (text) =>
      text.replaceAll(address, strictUrl).replaceAll(email, "<email>"),
    strictUrl,
    url,
  };
};

export const wasHint = (rel: string | null) => hint.test(rel ?? "");
export const targetOf = (isExcluded: boolean, isMasked: boolean) => {
  if (isExcluded) {
    return blockTypes.exclude;
  }
  return isMasked ? blockTypes.mask : 0;
};
