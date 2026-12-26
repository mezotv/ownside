import { memberOf } from "@ownside/core/forms";

import type { Fields } from "./values.js";
import { isCallable } from "./values.js";

type Target<Item extends Element, Result> =
  | Result
  | ((element: Item) => Result);
/** One element, a list, or a jQuery-style collection. */
export type Elements<Item extends Element> =
  | Item
  | Iterable<Item>
  | { toArray: () => Item[] }
  | null;
export interface LinkTracking {
  /** Send the event. The page waits for it, up to the time limit. */
  send: (
    event: string,
    properties: Fields | undefined,
    options: Fields
  ) => Promise<void>;
  signal: AbortSignal;
}

const listOf = <Item extends Element>(elements: Elements<Item>) => {
  if (!elements) {
    return [];
  }
  if (elements instanceof Element) {
    return [elements];
  }
  return "toArray" in elements ? elements.toArray() : [...elements];
};
const resolve = <Item extends Element, Result extends string | Fields>(
  target: Target<Item, Result>,
  element: Item
): Result =>
  isCallable<(element: Item) => Result>(target) ? target(element) : target;

const addressOf = (element: Element) =>
  element.getAttribute("href") ||
  element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ||
  element.getAttribute("xlink:href") ||
  element.querySelectorAll("a")[0]?.getAttribute("href");

/** Track clicks. A click that would leave the page waits for the event first. */
export const trackLinks = <Item extends Element>(
  elements: Elements<Item>,
  event: Target<Item, string>,
  properties: Target<Item, Fields> | undefined,
  options: Fields,
  { send, signal }: LinkTracking
) => {
  for (const element of listOf(elements)) {
    element.addEventListener(
      "click",
      async (click) => {
        // Page code can dispatch a plain event, which has no keys or buttons.
        const { button, ctrlKey, metaKey, shiftKey }: Partial<MouseEvent> =
          click;
        const address = addressOf(element);
        const sent = send(
          resolve(event, element),
          properties && resolve(properties, element),
          options
        );
        const opensElsewhere =
          (element.getAttribute("target") === "_blank" && address) ||
          ctrlKey ||
          shiftKey ||
          metaKey ||
          button === 1;
        if (opensElsewhere || !address) {
          return;
        }
        click.preventDefault();
        await sent;
        // The click was held back, so follow the link even after a refusal.
        location.href = address;
      },
      { signal }
    );
  }
};

type FormLibrary = (form: HTMLFormElement) => {
  off?: (name: "submit", listener: (event: Event) => void) => void;
  submit: (listener: (event: Event) => void) => void;
};
interface FormPage extends Window {
  jQuery?: FormLibrary;
  Zepto?: FormLibrary;
}

/** Track submissions. The form submits again, without events, once this is sent. */
export const trackForms = (
  forms: Elements<HTMLFormElement>,
  event: Target<HTMLFormElement, string>,
  properties: Target<HTMLFormElement, Fields> | undefined,
  options: Fields,
  { send, signal }: LinkTracking
) => {
  const page: FormPage = window;
  const library = page.jQuery ?? page.Zepto;
  for (const form of listOf(forms)) {
    if (!(form instanceof Element)) {
      throw new TypeError("Must pass HTMLElement to trackForm/trackSubmit.");
    }
    const listener = async (submission: Event) => {
      submission.preventDefault();
      await send(
        resolve(event, form),
        properties && resolve(properties, form),
        options
      );
      // A field can hide the method, and a page can replace it with its own.
      const submit = isCallable(form.submit)
        ? form.submit
        : memberOf(form, "submit");
      submit.call(form);
    };
    if (library) {
      const bound = library(form);
      bound.submit(listener);
      signal.addEventListener("abort", () => bound.off?.("submit", listener), {
        once: true,
      });
    } else {
      memberOf(form, "addEventListener").call(form, "submit", listener, {
        signal,
      });
    }
  }
};
