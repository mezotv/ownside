import { parentElement } from "@ownside/replay/dom";

import { blockTypes } from "./settings.js";
import type { BlockRule, Settings } from "./settings.js";
import type { View } from "./view.js";

const exclusion = (selector: string, consent = false): BlockRule => ({
  consent,
  selector,
  type: blockTypes.exclude,
});
const builtIn: BlockRule[] = [
  exclusion("input[type=password]"),
  exclusion("input[type=hidden]"),
  exclusion('[autocomplete*="cc-" i]'),
  exclusion("object:not([type^='image/'])"),
  exclusion("embed:not([type^='image/'])"),
  exclusion("noscript"),
  exclusion(".fs-hide"),
  exclusion(".fs-exclude"),
  exclusion(".fs-block"),
  exclusion(".fs-exclude-without-consent", true),
  exclusion(".fs-record-with-consent", true),
  { consent: false, selector: ".fs-mask", type: blockTypes.mask },
  {
    consent: true,
    selector: ".fs-mask-without-consent",
    type: blockTypes.mask,
  },
  { consent: false, selector: ".fs-unmask", type: blockTypes.unmask },
  {
    consent: true,
    selector: ".fs-unmask-with-consent",
    type: blockTypes.unmask,
  },
];

const editable = '[contenteditable]:not([contenteditable="false" i])';
/** What is in an editable element counts itself, so that no closer rule can unmask it. */
const typed = `input,select,select option,textarea,${editable},${editable} *`;

/** Showing what was typed turns such a field into a plain one, which stays as private. */
const secretFields = new WeakSet<Element>();
export const wasSecret = (type: string | null) =>
  type?.toLowerCase() === "password";
export const keepSecret = (field: Element) => {
  secretFields.add(field);
};
const isSecret = (element: Element) => {
  if (
    element.localName === "input" &&
    wasSecret(element.getAttribute("type"))
  ) {
    secretFields.add(element);
  }
  return secretFields.has(element);
};

/** The fields whose content stays private because the page did not ask to record it. */
export const privateFields = (
  recordInputs: boolean | string,
  isReadable: (selector: string) => boolean
) => {
  if (recordInputs === true) {
    return;
  }
  // A selector that cannot be read must not reveal anything.
  return recordInputs && isReadable(recordInputs)
    ? `:is(${typed}):not(:is(${recordInputs}),:is(${recordInputs}) *)`
    : typed;
};

/** What the rules say about an element itself, without its surroundings. */
export interface Block {
  defer: boolean;
  keep: boolean;
  /** Exclusion, masking, unmasking or none, by strictness. */
  privacy: number;
  watch: boolean;
}

export const privacyLevels = { exclude: 3, mask: 2, none: 0, unmask: 1 };
const levelOf = new Map<number, number>([
  [blockTypes.exclude, privacyLevels.exclude],
  [blockTypes.mask, privacyLevels.mask],
  [blockTypes.unmask, privacyLevels.unmask],
]);

export const isReadable = ({ document }: View, selector: string) => {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
};

/** A privacy rule that cannot be read applies to everything. Other rules are left out. */
const usable = (view: View, { selector, type }: BlockRule) => {
  if (!selector.trim() || selector.startsWith("//")) {
    return;
  }
  if (isReadable(view, selector)) {
    return selector;
  }
  return levelOf.has(type) ? "*" : undefined;
};

/** Rules for each type and for each answer about consent, joined to one selector. */
const joinRules = (view: View, rules: BlockRule[], consent: boolean) => {
  const selectors = new Map<number, string>();
  for (const rule of rules) {
    const applies =
      !rule.consent || (rule.type === blockTypes.unmask) === consent;
    const selector = applies ? usable(view, rule) : undefined;
    if (selector) {
      const known = selectors.get(rule.type);
      selectors.set(rule.type, known ? `${known},${selector}` : selector);
    }
  }
  return selectors;
};

const always = (rules: BlockRule[], type: number) =>
  rules.map(({ selector }) => ({ consent: false, selector, type }));

export type FindBlock = (element: Element, consent: boolean) => Block;

/** Whether the closest rule around a frame hides what is in it. Other origins are out of reach. */
export const isMaskedAround = (
  view: Pick<View, "frameElement">,
  findBlock: FindBlock,
  consent: boolean
) => {
  let element = view.frameElement;
  while (element) {
    const { privacy } = findBlock(element, consent);
    if (privacy !== privacyLevels.none) {
      return privacy !== privacyLevels.unmask;
    }
    element =
      parentElement(element) ??
      element.ownerDocument.defaultView?.frameElement ??
      null;
  }
  return false;
};

export const createBlocks = (
  settings: Settings,
  view: View,
  hidden?: string
): FindBlock => {
  const canvas = settings.flags.CanvasWatcherMode;
  const rules = [
    ...builtIn,
    ...(hidden
      ? [{ consent: false, selector: hidden, type: blockTypes.mask }]
      : []),
    ...settings.blocks,
    ...(canvas ? [] : [exclusion("canvas")]),
    ...always(settings.watches, blockTypes.watch),
    ...always(settings.deferreds, blockTypes.defer),
    ...settings.keeps
      .filter(({ type }) => type === blockTypes.exclude)
      .map((rule) => ({ ...rule, type: blockTypes.keep })),
  ];
  const without = joinRules(view, rules, false);
  const withConsent = joinRules(view, rules, true);

  return (element, consent) => {
    const selectors = consent ? withConsent : without;
    const matches = (type: number) => {
      const selector = selectors.get(type);
      return selector !== undefined && element.matches(selector);
    };
    const strictest = isSecret(element)
      ? blockTypes.exclude
      : [blockTypes.exclude, blockTypes.mask, blockTypes.unmask].find(matches);
    return {
      defer: matches(blockTypes.defer),
      keep: matches(blockTypes.keep),
      privacy: levelOf.get(strictest ?? 0) ?? privacyLevels.none,
      watch: matches(blockTypes.watch),
    };
  };
};
