import { replaceCssAddresses } from "@ownside/core/css-addresses";
import { isText } from "@ownside/core/values";
import {
  EventType,
  IncrementalSource,
  NodeKind,
  PointerKind,
} from "@ownside/replay/protocol";
import type {
  AddedRule,
  Attributes,
  AttributeValue,
  DocumentRecord,
  ElementRecord,
  MutationData,
  NodeRecord,
  ReplayEvent,
  StyleSheetRuleData,
} from "@ownside/replay/protocol";
import type { RecordOptions } from "@ownside/replay/record";

import { cleanAddress } from "../addresses.js";

/** Attributes that say something to the visitor. */
const spoken = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "content",
  "label",
  "placeholder",
  "summary",
  "title",
]);
/** Data attributes that only carry the state of a component. */
const states = new Set(
  "active align checked closed disabled expanded focus headlessui-state highlighted hover motion open orientation placeholder pressed selected side size slot state swipe theme variant".split(
    " "
  )
);
const links = new Set([
  "action",
  "background",
  "cite",
  "data",
  "formaction",
  "href",
  "poster",
  "rr_src",
  "src",
  "xlink:href",
]);
const omitted = new Set([
  "imagesrcset",
  "ping",
  "selected",
  "srcdoc",
  "srcset",
]);
const inlineAddress = /^(?:data:image\/|#)/iu;
/** Parts of a page that stay hidden, even inside an element that shows its text. */
const hidden =
  ':is(textarea,title,[contenteditable]:not([contenteditable="false"]),.rr-mask)';

const hide = (text: string) => text.replaceAll(/\S/gu, "*");
const hideAll = (text: string) => "*".repeat(text.length);
const isSpoken = (name: string) =>
  spoken.has(name) ||
  (name.startsWith("data-") &&
    !name.startsWith("data-replay-") &&
    !states.has(name.slice(5)));

export interface PrivacyRules {
  maskPatterns: readonly string[] | undefined;
  /** Hide all text. Defaults to true. */
  maskText?: boolean | undefined;
  /** Record frames from this site. Defaults to false. */
  recordIframes?: boolean | undefined;
}

export const recordingRules = ({
  maskText = true,
  recordIframes = false,
}: PrivacyRules): Partial<RecordOptions> => ({
  blockClass: "rr-block",
  blockSelector: `[data-replay-block]${recordIframes ? "" : ",iframe"}`,
  collectFonts: false,
  keepMaskedSelector: hidden,
  maskAllInputs: true,
  maskAllText: maskText,
  maskInputOptions: { password: true },
  maskTextClass: "rr-mask",
  omitSelector: "noscript,base,meta,template",
  recordCanvas: false,
  recordFrames: recordIframes,
  slimDOM: true,
  unmaskTextSelector: "[data-replay-unmask]",
});

const hasDoctype = ({ childNodes }: DocumentRecord) =>
  childNodes.some(({ type }) => type === NodeKind.DocumentType);

/** Databuddy expects the value of every field, and only the size of a hidden element. */
const describeControl = (node: ElementRecord) => {
  const { attributes, tagName } = node;
  if (node.needBlock) {
    Reflect.deleteProperty(node, "needBlock");
    Reflect.deleteProperty(attributes, "class");
  } else if (tagName === "select") {
    Reflect.deleteProperty(attributes, "value");
  } else if (tagName === "input" || tagName === "textarea") {
    const isChoice = ["checkbox", "radio"].includes(String(attributes.type));
    attributes.value ??= isChoice ? "on" : "";
  }
};

/** Remove addresses' queries, labels and field values from recorded events. */
export const createCleaner = (patterns: readonly string[] | undefined) => {
  const cleanLink = (address: string) => {
    const base = document.baseURI;
    if (/^\/(?!\/)/u.test(address)) {
      return cleanAddress(address, { patterns });
    }
    return URL.canParse(address, base)
      ? cleanAddress(new URL(address, base).href, { patterns })
      : "";
  };
  const cleanCss = (css: string) =>
    replaceCssAddresses(css, (address) =>
      inlineAddress.test(address) ? undefined : cleanLink(address)
    );
  /** Changed texts only have an ID, so remember which of them are styles. */
  const styleTexts = new Set<number>();
  const cleanValue = (name: string, value: AttributeValue) => {
    if (!isText(value)) {
      return value;
    }
    if (name === "value") {
      return hideAll(value);
    }
    if (isSpoken(name)) {
      return hide(value);
    }
    if (links.has(name)) {
      return name.endsWith("href") && value.startsWith("#")
        ? value
        : cleanLink(value);
    }
    return name === "style" || name === "_cssText" ? cleanCss(value) : value;
  };
  const cleanAttributes = (attributes: Attributes) => {
    for (const [name, value] of Object.entries(attributes)) {
      const key = name.toLowerCase();
      if (omitted.has(key) || key.startsWith("on")) {
        Reflect.deleteProperty(attributes, name);
      } else {
        attributes[name] = cleanValue(name === "_cssText" ? name : key, value);
      }
    }
  };
  const cleanNode = (root: NodeRecord) => {
    const remaining = [root];
    let node = remaining.pop();
    while (node) {
      Reflect.deleteProperty(node, "rootId");
      if (node.type === NodeKind.Document && !hasDoctype(node)) {
        node.compatMode ??= "CSS1Compat";
      }
      if (node.type === NodeKind.Element) {
        describeControl(node);
        cleanAttributes(node.attributes);
      }
      if (node.type === NodeKind.Text && node.isStyle) {
        styleTexts.add(node.id);
        node.textContent = cleanCss(node.textContent);
      }
      if ("childNodes" in node) {
        remaining.push(...node.childNodes);
      }
      node = remaining.pop();
    }
  };
  const cleanMutation = ({ adds, attributes, texts }: MutationData) => {
    for (const { node } of adds) {
      cleanNode(node);
    }
    for (const changed of attributes) {
      cleanAttributes(changed.attributes);
    }
    for (const text of texts) {
      if (text.value && styleTexts.has(text.id)) {
        text.value = cleanCss(text.value);
      }
    }
  };
  const cleanRules = (rules: readonly AddedRule[] = []) => {
    for (const added of rules) {
      added.rule = cleanCss(added.rule);
    }
  };
  /** Changed rules keep the text that the page wrote, or that the browser read from it. */
  const cleanSheet = (data: StyleSheetRuleData) => {
    cleanRules(data.adds);
    for (const name of ["replace", "replaceSync"] as const) {
      const css = data[name];
      if (css) {
        data[name] = cleanCss(css);
      }
    }
  };
  /** Clean one event in place. */
  return (event: ReplayEvent) => {
    if (event.type === EventType.Meta) {
      event.data.href = cleanLink(event.data.href);
    } else if (event.type === EventType.FullSnapshot) {
      styleTexts.clear();
      cleanNode(event.data.node);
    } else if (event.type === EventType.IncrementalSnapshot) {
      const { data } = event;
      if (data.source === IncrementalSource.Mutation) {
        cleanMutation(data);
      } else if (data.source === IncrementalSource.StyleSheetRule) {
        cleanSheet(data);
      } else if (data.source === IncrementalSource.AdoptedStyleSheet) {
        for (const { rules } of data.styles ?? []) {
          cleanRules(rules);
        }
      } else if (data.source === IncrementalSource.Input) {
        data.text = hideAll(data.text);
      } else if (
        data.source === IncrementalSource.MouseInteraction &&
        data.pointerType === PointerKind.Mouse
      ) {
        Reflect.deleteProperty(data, "pointerType");
      } else if (
        data.source === IncrementalSource.StyleDeclaration &&
        data.set?.value
      ) {
        data.set.value = cleanCss(data.set.value);
      }
    }
    return event;
  };
};
