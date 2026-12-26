import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { ActionHandler } from "./guide-actions.js";
import { parameterOf, textAt } from "./paths.js";
import { findOne } from "./selectors.js";

const clickRest = 500;
const retryRest = 250;
const mostRetries = 10;

const isDisabled = (element: Element) =>
  "disabled" in element && Boolean(element.disabled);
/** Write a value the way a visitor does, so that frameworks notice it. */
const fill = (element: Element, value: string) => {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    Reflect.set(prototype, "value", value, element);
  } else {
    Reflect.set(element, "value", value);
  }
  element.dispatchEvent(
    new InputEvent("input", { bubbles: true, data: value.at(-1) ?? null })
  );
  element.dispatchEvent(new InputEvent("change", { bubbles: true }));
};
const press = (element: Element) => {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    element.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true })
    );
  }
  if (element instanceof HTMLElement) {
    element.click();
  }
};

/** Fill in fields and press buttons of the page when a guide asks for it. */
export const createAutomation = ({
  report,
  signal,
}: Context): ActionHandler => {
  let queue: Fields[] = [];
  const giveUp = (item: Fields, reason: string) => {
    queue = [];
    report(`The element for the automation "${String(item.id)}" ${reason}`);
  };
  const act = (item: Fields, retries: number) =>
    later(signal, retryRest, () => {
      const element = findOne(textAt(item.target, "elementPathRules"));
      if ((!element || isDisabled(element)) && retries > 0) {
        act(item, retries - 1);
        return;
      }
      if (!element || isDisabled(element)) {
        giveUp(item, element ? "is disabled" : "was not found");
        return;
      }
      if (item.type === "autofill") {
        fill(element, String(item.value ?? ""));
      } else if (item.type === "autoclick") {
        press(element);
      }
      queue.shift();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      runNext();
    });
  const runNext = () => {
    const [item] = queue;
    if (item) {
      later(signal, item.type === "autoclick" ? clickRest : 0, () =>
        act(item, mostRetries)
      );
    }
  };
  return ({ parameters, step }) => {
    const known = listOf(step.guide.data.automations).map((item) =>
      fieldsOf(item)
    );
    const chosen = listOf(parameterOf(parameters, "automationIds"))
      .map((id) => known.find((item) => item.id === id))
      .filter((item) => item !== undefined);
    const last = chosen.at(-1);
    if (!last || queue.some(({ id }) => id === last.id)) {
      return;
    }
    const isIdle = queue.length === 0;
    queue.push(...chosen);
    if (isIdle) {
      runNext();
    }
  };
};
