import { blockedAttributes, readAttributes } from "@ownside/replay/attributes";
import type { Mirror } from "@ownside/replay/mirror";
import { createPrivacy } from "@ownside/replay/privacy";
import type { AttributeValue } from "@ownside/replay/protocol";

import type { Loose } from "./detail.js";
import { describeElement } from "./elements.js";
import { createBreadcrumb } from "./replay-events.js";
import type { PrivacyRules } from "./replay-options.js";

const recorded = new Set([
  "alt",
  "aria-disabled",
  "aria-label",
  "class",
  "data-sentry-component",
  "disabled",
  "id",
  "name",
  "role",
  "title",
]);
const testIds = new Set(["data-test-id", "data-testid"]);

export const interactiveParent = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest("button,a") ?? target)
    : undefined;

/** Describe elements the way the recording shows them, with masked text. */
export const createDescriber = (
  rules: PrivacyRules,
  mirror: () => Mirror | undefined
) => {
  const privacy = createPrivacy(rules);
  /** The path to an element must not show what the recording masks. */
  const readMasked = (element: Element, name: string) =>
    privacy.attribute(name, element.getAttribute(name) ?? "", element);
  const attributesOf = (element: Element) => {
    const all = privacy.blocked(element)
      ? blockedAttributes(element)
      : readAttributes(element, privacy, { inlineStylesheet: false });
    const kept: Record<string, AttributeValue> = {};
    for (const [name, value] of Object.entries(all)) {
      if (recorded.has(name)) {
        kept[name] = value;
      } else if (testIds.has(name)) {
        kept.testId = value;
      }
    }
    const component = all["data-sentry-element"];
    if (component && !kept["data-sentry-component"]) {
      kept["data-sentry-component"] = component;
    }
    return kept;
  };
  const textOf = (element: Element) => {
    if (privacy.blocked(element)) {
      return "";
    }
    const masked = privacy.maskedTextTree(element);
    return [...element.childNodes]
      .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
      .map(({ textContent }) => {
        const text = textContent ?? "";
        return (masked ? privacy.text(text, element) : text).trim();
      })
      .join("");
  };
  return {
    /** A breadcrumb with the recorded node that the visitor used. */
    breadcrumb(category: string, target: EventTarget | null, extra?: Loose) {
      const element = target instanceof Element ? target : undefined;
      const id = mirror()?.id(element) ?? -1;
      const data: Loose =
        element && id !== -1
          ? {
              node: {
                attributes: attributesOf(element),
                id,
                tagName: element.localName.toLowerCase(),
                textContent: textOf(element),
              },
              nodeId: id,
            }
          : {};
      return createBreadcrumb({
        category,
        data: { ...data, ...extra },
        message:
          describeElement(
            target instanceof Node ? target : null,
            [],
            200,
            readMasked
          ) || "<unknown>",
      });
    },
  };
};
export type Describer = ReturnType<typeof createDescriber>;
