import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import { isPassiveAddress } from "@ownside/widget/markup";

import type { Config } from "./config.js";
import { progressCircle } from "./guide-drawings.js";
import { addRules, rulesOf, ruleText, setStyles } from "./guide-styles.js";
import type { Step } from "./guide-types.js";

const allowed = new Set(
  "allow allowfullscreen alt alt-text autofocus class cols contenteditable referrerpolicy dir for frameborder href id loading name placeholder placement rows role sandbox scoped src start style tabindex target title type value".split(
    " "
  )
);
/** Whether guides of Pendo have this attribute. */
export const isKnownProperty = (name: string) =>
  allowed.has(name) || /^(?:aria|data)-/u.test(name);
const referrerPolicies = new Set([
  "strict-origin",
  "strict-origin-when-cross-origin",
]);
const heading = /^h[1-6]$/iu;
const holdsHeading = (node: Fields): boolean =>
  listOf(node.children)
    .map((child) => fieldsOf(child))
    .some((child) => heading.test(String(child.type)) || holdsHeading(child));
/** Throw for an attribute that no guide of Pendo has, because the data is damaged. */
const checkProperties = (properties: Fields, node: Fields, step: Step) => {
  for (const [name, value] of Object.entries(properties)) {
    if (!isKnownProperty(name) || (node.type === "embed" && name === "src")) {
      throw new Error(
        `illegal building block key "${name}" found on guide "${step.guide.id}" step "${step.id}"`
      );
    }
    if (name === "referrerpolicy" && !referrerPolicies.has(String(value))) {
      throw new Error(
        `illegal value "${String(value)}" for building block key "${name}" found on guide "${step.guide.id}" step "${step.id}"`
      );
    }
  }
};
const addresses = new Set(["href", "src"]);

export interface GuideAction {
  action: string;
  element: Element;
  parameters: Value;
  source?: string | undefined;
}
/** A node of a list. Its actions belong to `step`, when that is not the list itself. */
export interface ListedNode {
  node: Fields;
  step?: Step | undefined;
}
export type NodeTemplate = (node: Fields, step: Step) => ListedNode[];
export interface NodeBuilderOptions {
  config: Config;
  /** Replace a node that stands for a list, such as the modules of a resource center. */
  expand: NodeTemplate;
  /** The name of the guide with an ID, for lists of guides. */
  nameOf: (guideId: string | undefined) => string | undefined;
  onAction: (step: Step, action: GuideAction, event: Event) => void;
  /** Build the regions around the target instead of the node for them. */
  onBackdrop: (step: Step, node: Fields) => HTMLElement | undefined;
}
export interface BuiltStep {
  element: HTMLElement;
  /** Pictures and frames that change the size of the step once they load. */
  pictures: HTMLElement[];
  removeRules: () => void;
}
/** Whether a step waits for this picture or frame before it shows. */
const isAwaited = (element: HTMLElement, type: string) => {
  if (element.getAttribute("loading") === "lazy") {
    return false;
  }
  return type === "img"
    ? element.hasAttribute("src") &&
        !element.id.includes("badge") &&
        !element.classList.contains("bb-control")
    : type === "iframe" && !element.className.includes("_pendo-video");
};
/** Turn the nodes of a step into elements. Data never becomes markup or code. */
export const createNodeBuilder = ({
  config,
  expand,
  nameOf,
  onAction,
  onBackdrop,
}: NodeBuilderOptions) => {
  const setProperties = (element: HTMLElement, node: Fields, step: Step) => {
    const properties = fieldsOf(node.props);
    const dark = step.isDark ? fieldsOf(node.darkModeProps) : {};
    checkProperties(properties, node, step);
    checkProperties(dark, node, step);
    for (const [name, value] of Object.entries(properties)) {
      if (name === "style") {
        setStyles(
          element,
          { ...fieldsOf(value), ...fieldsOf(dark.style) },
          config
        );
      } else if (
        isPresent(value) &&
        (!addresses.has(name) || isPassiveAddress(String(value)))
      ) {
        element.setAttribute(name, String(value));
      }
    }
  };
  const listen = (element: HTMLElement, node: Fields, step: Step) => {
    for (const action of listOf(node.actions).map((item) => fieldsOf(item))) {
      const name = textOf(action.action);
      const type = textOf(action.eventType);
      if (name === "renderGuidesListItem") {
        const guideName = nameOf(textOf(listOf(action.parameters)[0]));
        if (guideName === undefined) {
          element.style.display = "none";
        } else {
          element.textContent = guideName;
        }
      }
      if (name && type && !action.ignore) {
        const source = textOf(action.source);
        const isOwnOnly = name === "showElements" || name === "hideElements";
        element.addEventListener(type, (event) => {
          if (
            !isOwnOnly ||
            (event.target instanceof Element && event.target.id === source)
          ) {
            const target =
              event.target instanceof Element ? event.target : element;
            onAction(
              step,
              {
                action: name,
                element: target,
                parameters: action.parameters,
                source,
              },
              event
            );
          }
        });
      }
    }
    const isSearch = listOf(node.actions).some(
      (item) => fieldsOf(item).action === "searchGuides"
    );
    const placeholder = element.getAttribute("placeholder");
    if (
      isSearch &&
      placeholder &&
      !element.hasAttribute("aria-label") &&
      !element.hasAttribute("aria-labelledby")
    ) {
      element.setAttribute("aria-label", placeholder);
    }
  };
  return (content: Fields, owner: Step, root: Node): BuiltStep => {
    const pictures: HTMLElement[] = [];
    const cleanups: (() => void)[] = [];
    const build = (node: Fields, step: Step): HTMLElement | undefined => {
      const properties = fieldsOf(node.props);
      const type = textOf(node.type) ?? "div";
      if (properties.id === "pendo-backdrop") {
        return onBackdrop(step, node);
      }
      if (type === "style") {
        const text = ruleText(rulesOf(node, config));
        if (text) {
          cleanups.push(addRules(text, step.id, root, config));
        }
        return;
      }
      if (type.toLowerCase() === "script") {
        return document.createElement("noscript");
      }
      const element = document.createElement(
        heading.test(type) && holdsHeading(node) ? "div" : type
      );
      setProperties(element, node, step);
      if (node.content && !isFields(node.content)) {
        // Authors break lines in their texts.
        element.style.whiteSpace = "pre-wrap";
        element.textContent = String(node.content);
      }
      if (node.svgWidgetId) {
        element.append(progressCircle(node, step.isDark));
      }
      listen(element, node, step);
      for (const child of listOf(node.children).map((item) => fieldsOf(item))) {
        const nodes: ListedNode[] = child.templateName
          ? expand(child, step)
          : [{ node: child }];
        for (const item of nodes) {
          const built = build(item.node, item.step ?? step);
          if (built) {
            element.append(built);
          }
        }
      }
      if (isAwaited(element, type)) {
        pictures.push(element);
      }
      return element;
    };
    const removeRules = () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
    try {
      const element = build(content, owner);
      if (!element) {
        throw new Error(`Step "${owner.id}" has no content`);
      }
      return { element, pictures, removeRules };
    } catch (error) {
      removeRules();
      throw error;
    }
  };
};
export type NodeBuilder = ReturnType<typeof createNodeBuilder>;
