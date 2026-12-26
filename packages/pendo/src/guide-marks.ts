import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { GuideScriptEvent } from "./guide-scripts.js";
import type { Step } from "./guide-types.js";
import { textAt } from "./paths.js";

/** Follow what happens to the step, as scripts of the page do. */
export type Listen = (
  name: string,
  listener: (event: GuideScriptEvent) => void
) => void;
/** A feature that authors turn on with a mark such as `{required/}` in a text. */
export interface Mark {
  accepts: (step: Step) => boolean;
  run: (step: Step, listen: Listen) => void;
}
export const guideContainer = '[id^="pendo-guide-container"]';
const textClasses = [
  "_pendo-simple-text",
  "_pendo-text-link",
  "_pendo-text-list-item",
  "_pendo-text-plain",
];
export const holdsText = ({ classList }: Element) =>
  textClasses.some((name) => classList.contains(name));
export const select = (root: ParentNode | undefined, selector: string) => [
  ...(root?.querySelectorAll<HTMLElement>(selector) ?? []),
];
export const elementOf = (step: Step, id: string) =>
  select(step.view?.base, `#${CSS.escape(id)}`)[0];
export const selectWith = (step: Step, selector: string, text: string) =>
  select(step.view?.base, selector).filter((element) =>
    element.textContent?.includes(text)
  );
export const pollOf = (element: Element | undefined) =>
  element instanceof HTMLElement ? element.dataset.pendoPollId : undefined;
export const byPoll = (id: string) =>
  `[data-pendo-poll-id="${CSS.escape(id)}"]`;

const cutFromNodes = (node: Node, mark: string): boolean => {
  for (const child of node.childNodes) {
    if (child instanceof Text) {
      if (child.data.includes(mark)) {
        child.data = child.data.replace(mark, "");
        return true;
      }
    } else if (cutFromNodes(child, mark)) {
      return true;
    }
  }
  return false;
};
/** Take a mark out of an element that holds a text itself. */
export const cutMark = (element: HTMLElement, mark: string) => {
  if (element.classList.contains("_pendo-nps-open-text-poll-question")) {
    element.normalize();
    cutFromNodes(element, mark);
  }
  if (
    element.textContent?.includes(mark) &&
    (["a", "button", "label"].includes(element.localName) ||
      (element.children.length === 0 && holdsText(element)))
  ) {
    element.textContent = element.textContent.replace(mark, "");
  }
};
/** The buttons of a step that do something, as the server describes them. */
export const buttonNodes = (node: Fields | undefined): Fields[] =>
  node
    ? [
        ...(node.type === "button" && node.actions ? [node] : []),
        ...listOf(node.children).flatMap((child) =>
          buttonNodes(fieldsOf(child))
        ),
      ]
    : [];
export const actionsOf = (node: Fields) =>
  listOf(node.actions).map((action) => fieldsOf(action));
export const submits = (node: Fields) =>
  actionsOf(node).some(({ action }) =>
    ["submitPoll", "submitPollAndGoToStep"].includes(String(action))
  );
export const nodeId = (node: Fields) => textAt(node, "props.id") ?? "";
